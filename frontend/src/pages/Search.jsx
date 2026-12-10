import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRightOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Layout, List, Skeleton, Typography } from 'antd'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'
import useDocumentReturnFocus, { useDocumentReturnTarget } from '../navigation/useDocumentReturnFocus'
import { usePageRequest } from '../auth/PageSessionContext'
import { requestFailureMessage } from '../api/requestError'
import WorkspaceHeader from '../components/WorkspaceHeader'
import DocumentUpdatedAt from '../components/DocumentUpdatedAt'
import SearchExcerpt from '../components/SearchExcerpt'
import { searchTitleParts } from '../search/snippet'
import WorkspacePageHeading from '../components/WorkspacePageHeading'

const PAGE_SIZE = 10

export default function Search() {
  const request = usePageRequest()
  const location = useLocation()
  const returnTarget = useDocumentReturnTarget(location)
  const sourcePath = location.pathname + location.search + location.hash
  const [params, setParams] = useSearchParams()
  const query = (params.get('q') || '').trim()
  const rawPage = Number(params.get('page') || 1)
  const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage <= 1000 ? rawPage : 1
  const returnedInput = returnTarget?.searchInputDraft ?? query
  const [searchField, setSearchField] = useState(() => ({ query, value: returnedInput }))
  if (searchField.query !== query) setSearchField({ query, value: returnedInput })
  const input = searchField.value
  const [excerptExpansion, setExcerptExpansion] = useState(null)
  const searchInput = useRef(null)
  const resultRegion = useRef(null)
  const [read, setRead] = useState(null)
  const [retry, setRetry] = useState(0)
  const readKey = JSON.stringify([query, page, retry])
  const currentKey = useRef(readKey), activeRequest = useRef(null)
  currentKey.current = readKey
  const validationError = query.length > 100 ? '搜索内容不能超过 100 个字符' : ''
  const validQuery = Boolean(query && !validationError)
  const currentRead = read?.key === readKey ? read : null
  const ready = validQuery && currentRead?.status === 'success'
  useDocumentReturnFocus(ready)
  const loading = validQuery && (!currentRead || currentRead.status === 'loading')
  const error = validationError || (currentRead?.status === 'error' ? currentRead.error : '')
  const results = ready ? currentRead.list : []
  const total = ready ? currentRead.total : 0
  const expandedIds = excerptExpansion?.locationKey === location.key ? excerptExpansion.ids
    : Array.isArray(returnTarget?.expandedSearchExcerptIds) ? returnTarget.expandedSearchExcerptIds : []
  const visibleExpandedIds = results.filter(item => expandedIds.includes(item.id)).map(item => item.id)
  const documentState = visibleExpandedIds.length ? { expandedSearchExcerptIds: visibleExpandedIds } : {}
  if (input !== query) documentState.searchInputDraft = input

  function setInput(value) {
    setSearchField({ query, value })
  }

  function toggleExcerpt(id) {
    setExcerptExpansion({
      locationKey: location.key,
      ids: expandedIds.includes(id) ? expandedIds.filter(value => value !== id) : [...expandedIds, id],
    })
  }

  const discardRead = useCallback(() => {
    const old = activeRequest.current
    activeRequest.current = null
    old?.controller.abort()
    setRead(null)
  }, [])
  const changePage = useCallback((next, replace = false) => {
    discardRead()
    setParams({ q: query, page: String(next) }, { replace })
  }, [discardRead, query, setParams])

  useEffect(() => {
    const controller = new AbortController()
    const attempt = { key: readKey, controller }
    activeRequest.current = attempt
    const current = () => activeRequest.current === attempt && currentKey.current === attempt.key && !controller.signal.aborted
    setRead({ key: readKey, status: validQuery ? 'loading' : 'idle' })
    if (validQuery) {
      request.get('/search', { params: { q: query, page, size: PAGE_SIZE }, signal: controller.signal })
        .then((response) => {
          if (!current()) return
          const data = response.data
          if (!Number.isSafeInteger(data?.total) || data.total < 0 || !Array.isArray(data.list)) throw new Error('搜索响应无效')
          const lastPage = Math.max(1, Math.ceil(Math.min(data.total, 10000) / PAGE_SIZE))
          if (page > lastPage) {
            changePage(lastPage, true)
            return
          }
          setRead({ key: readKey, status: 'success', list: data.list, total: data.total })
        })
        .catch((failure) => {
          if (current()) setRead({ key: readKey, status: 'error', error: requestFailureMessage(failure, '搜索暂时无法加载，请重试。') })
        })
        .finally(() => { if (current()) activeRequest.current = null })
    }
    return () => { controller.abort(); if (activeRequest.current === attempt) activeRequest.current = null }
  }, [query, page, readKey, validQuery, changePage, request])

  function search(value) {
    const next = value.trim()
    setInput(next)
    discardRead()
    if (next === query && page === 1) setRetry(value => value + 1)
    else setParams(next ? { q: next } : {})
  }
  function retrySearch() {
    if (loading || !validQuery) return
    focusWorkspaceRegion(resultRegion.current)
    discardRead()
    setRetry(value => value + 1)
  }
  function openPage(next) {
    if (next === page) return
    focusWorkspaceRegion(resultRegion.current)
    changePage(next)
  }
  function clearSearch() {
    search('')
    searchInput.current?.focus()
  }

  const foundStatus = total === 0 ? '没有找到相关文档'
    : total > PAGE_SIZE ? `第 ${page} 页 · 共 ${total} 篇` : `找到 ${total} 篇可访问的文档`
  const resultStatus = loading ? '正在搜索…'
    : ready ? foundStatus : error ? '' : '可按标题或正文查找有权限访问的文档。'
  const showAppliedQuery = validQuery && input.trim() !== query

  return (
    <Layout className="app-shell"><WorkspaceHeader title="搜索" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap document-search">
      <WorkspacePageHeading title="搜索文档" />
      <div role="search" aria-label="文档搜索">
        <Input.Search ref={searchInput} aria-label="搜索标题和正文" placeholder="搜索标题和正文" value={input} maxLength={100}
          onChange={event => setInput(event.target.value)} onSearch={search} size="large" enterButton="搜索" />
      </div>
      <div className="search-result-summary">
        <p role="status">
          {showAppliedQuery && <span className="search-applied-query">当前查询「<strong>{query}</strong>」</span>}
          {resultStatus}
        </p>
        {(query || input) && <Button type="text" onClick={clearSearch}>清除搜索</Button>}
      </div>
      <section ref={resultRegion} tabIndex={-1} aria-label="搜索结果" aria-busy={loading} className="search-results">
        {error && <Alert type="error" showIcon message={error}
          action={validQuery && <Button onClick={retrySearch}>重试搜索</Button>} />}
        {loading && <div className="search-loading" aria-hidden="true"><Skeleton title={false} paragraph={{ rows: 2 }} /></div>}
        {ready && total === 0 && <p className="search-empty-hint">试试减少关键词，或换一个文档标题或正文中的词。</p>}
        {ready && total > 10000 && <Typography.Paragraph type="secondary">最多显示前 10000 条结果，试试更具体的关键词。</Typography.Paragraph>}
        {results.length > 0 && <List rowKey="id" dataSource={results}
          pagination={ready && total > PAGE_SIZE ? { current: page, pageSize: PAGE_SIZE, total: Math.min(total, 10000), showSizeChanger: false, responsive: true, showLessItems: true, onChange: openPage } : false}
          renderItem={item => {
            const descriptionId = `search-result-context-${item.id}`
            const isOwner = item.isOwner === true
            const access = isOwner ? '我创建的' : item.permission === 2 ? '可编辑' : item.permission === 1 ? '只读' : '打开后查看权限'
            const owner = typeof item.ownerName === 'string' && item.ownerName.trim()
              ? item.ownerName.trim()
              : Number.isSafeInteger(item.ownerId) && item.ownerId > 0 ? `用户 #${item.ownerId}` : '暂不可用'
            return <List.Item className="search-result-item">
              <h2 className="search-result-title"><Link to={documentHref(item.id, sourcePath)} state={documentState} data-document-id={item.id}
                aria-label={item.title} aria-describedby={descriptionId}>
                <span className="search-result-title-text">{searchTitleParts(item.title, query).map((part, index) =>
                  part.highlighted ? <mark key={index}>{part.text}</mark> : part.text)}</span>
                <ArrowRightOutlined aria-hidden="true" />
              </Link></h2>
              <div id={descriptionId} className="search-result-metadata">
                <span>{access}</span>
                {!isOwner && <span className="search-result-owner">所有者：{owner}</span>}
                <span>文档 #{item.id}</span>
                <DocumentUpdatedAt value={item.updateTime} />
              </div>
              <SearchExcerpt snippet={item.snippet} title={item.title} documentId={item.id} descriptionId={descriptionId}
                expanded={expandedIds.includes(item.id)} onToggle={() => toggleExcerpt(item.id)} documentState={documentState}
                passageHref={documentHref(item.id, sourcePath, { locatePassage: true })} />
            </List.Item>
          }} />}
      </section>
      <Link to="/docs" className="search-document-list-link">返回文档列表</Link>
    </main></Layout>
  )
}
