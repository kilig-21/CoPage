import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Input, Layout, List, Pagination, Tooltip } from 'antd'
import ListEmptyState from '../components/ListEmptyState'
import { useLocation, useSearchParams } from 'react-router-dom'
import { usePageRequest } from '../auth/PageSessionContext'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import useDocumentLifecycle from '../api/useDocumentLifecycle'
import DocumentLifecycleFeedback from '../components/DocumentLifecycleFeedback'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'

const PAGE_SIZE=20
export default function Trash() {
  const request = usePageRequest()
  const location = useLocation()
  const sourcePath=location.pathname+location.search+location.hash
  const [params,setParams]=useSearchParams()
  const keyword=(params.get('keyword')||'').slice(0,200).trim()
  const [input,setInput]=useState(keyword)
  const filterField=useRef(null)
  const rawPage=Number(params.get('page')||1)
  const page=Number.isSafeInteger(rawPage)&&rawPage>0&&rawPage<=1000000?rawPage:1
  const setPage = useCallback(next => setParams({ ...(keyword ? { keyword } : {}), page: String(next) }), [keyword, setParams])
  const [docs,setDocs]=useState([])
  const [total,setTotal]=useState(0)
  const [refresh,setRefresh]=useState(0)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState('')
  const [loadedFrom,setLoadedFrom]=useState(null)
  const listKey=JSON.stringify([page,keyword,refresh])
  const currentKey=useRef(listKey)
  currentKey.current=listKey
  const listReady=loadedFrom===listKey&&!loading&&!error
  const reading=loading||(!error&&loadedFrom!==listKey)
  const [reviewId, setReviewId] = useState(null)
  const restoreTrigger = useRef(null)
  const cancelRestore = useRef(null)
  const restoreActions = useRef(null)
  const restoreControl=useRef(null)
  const restoreFeedback = useRef(null)
  const restoreFallback = useRef(null)
  const [focusResult,setFocusResult]=useState(false)
  const restoration=useDocumentLifecycle({operation:'restore',ready:listReady,
    onConfirmed:()=>{
      setFocusResult(document.activeElement===restoreControl.current)
      setRefresh(n=>n+1)
    }})
  function openRestoreReview(doc, event) {
    restoreFallback.current = null
    restoreTrigger.current = event.currentTarget
    setReviewId(doc.id)
  }

  function cancelRestoreReview() {
    if (restoration.busy) return
    restoreTrigger.current?.focus({ preventScroll: true })
    setReviewId(null)
  }

  function dismissRestoreReviewOnEscape(event) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || restoration.busy) return
    event.preventDefault()
    cancelRestoreReview()
  }

  async function restore(doc, event) {
    if (restoration.blocked) return
    const trigger = restoreTrigger.current
    const control = event.currentTarget
    restoreControl.current = control
    try {
      await restoration.run(doc)
    } finally {
      restoreControl.current = null
      if (document.activeElement === control || document.activeElement === document.body) restoreFallback.current = trigger
      setReviewId(null)
    }
  }

  useEffect(() => setReviewId(null), [listKey])
  useLayoutEffect(() => {
    if (reviewId !== null) {
      cancelRestore.current?.focus({ preventScroll: true })
      restoreActions.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      return
    }
    const trigger = restoreFallback.current
    restoreFallback.current = null
    if (!trigger || document.activeElement !== document.body) return
    if (restoreFeedback.current?.firstElementChild) focusWorkspaceRegion(restoreFeedback.current)
    else if (trigger.isConnected && !trigger.disabled) trigger.focus()
  }, [reviewId])
  useEffect(()=>setInput(keyword),[keyword])
  const applyFilter=value=>{
    if(restoration.busy)return
    const next=value.slice(0,200).trim()
    setInput(next)
    setParams({...(next?{keyword:next}:{}),page:'1'})
    if(next===keyword&&page===1)setRefresh(n=>n+1)
  }
  function clearFilter() {
    applyFilter('')
    filterField.current?.focus()
  }
  function refreshTrash() {
    if (reading || restoration.busy) return
    setRefresh(value => value + 1)
  }
  useEffect(()=>{
    const controller=new AbortController()
    const current=()=>!controller.signal.aborted&&currentKey.current===listKey
    setLoading(true);setError('')
    setDocs([]);setTotal(0)
    request.get('/doc/trash',{params:{page,size:PAGE_SIZE,keyword},signal:controller.signal})
      .then(response=>{
        if(!current())return
        const lastPage=Math.max(1,Math.ceil(response.data.total/PAGE_SIZE))
        if(page>lastPage){setPage(lastPage);return}
        setDocs(response.data.list);setTotal(response.data.total)
        setLoadedFrom(listKey)
      }).catch(ex=>{if(current()){setDocs([]);setError([400,401,403,404].includes(ex?.code)
        ? ex.message||'读取请求未获准，请核对当前账号。' : '回收站未能加载，请重试。')}})
      .finally(()=>{if(current())setLoading(false)})
    return ()=>controller.abort()
  }, [page, keyword, listKey, request, setPage])
  return <Layout className="app-shell">
    <WorkspaceHeader title="回收站" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap trash-workspace">
      <WorkspacePageHeading title="回收站" description="仅显示你拥有的已删除文档。">
        <Tooltip title="刷新回收站">
          <Button type="text" className="trash-refresh" icon={<ReloadOutlined aria-hidden="true" />} aria-label="刷新回收站"
            aria-disabled={reading || restoration.busy} onClick={refreshTrash}><span className="trash-refresh-label">刷新</span></Button>
        </Tooltip>
      </WorkspacePageHeading>
      <Input.Search ref={filterField} className="trash-search cp-secondary-search" aria-label="按标题查找已删除文档"
        placeholder="按文档标题查找" maxLength={200} value={input} disabled={restoration.busy}
        onChange={event=>setInput(event.target.value)} onSearch={applyFilter} enterButton="查找" />
      <div className="trash-search-summary">
        {listReady&&<span role="status">{keyword?'匹配的已删除文档：':'回收站文档：'}{total} 篇</span>}
        {keyword&&<Button type="link" disabled={restoration.busy} onClick={clearFilter}>清除查找</Button>}
      </div>
      {error&&<Alert type="error" showIcon message={error} action={<Button disabled={loading} onClick={refreshTrash}>重试</Button>} />}
      <div ref={restoreFeedback} tabIndex={-1} className="trash-restore-feedback">
        <DocumentLifecycleFeedback lifecycle={restoration} returnTo={sourcePath} focusResult={focusResult} />
      </div>
      <Card className="trash-list-card" role="region" aria-label="已删除文档" aria-busy={reading}>
        <List rowKey="id" loading={{ spinning: reading, tip: '正在加载…' }} dataSource={listReady?docs:[]}
        locale={{emptyText:error?'列表暂不可用':<ListEmptyState description={keyword?'没有匹配标题的已删除文档，试试其他关键词或清除查找':'回收站是空的'} />}}
        renderItem={doc => {
          const expanded = reviewId === doc.id
          const pending = restoration.pendingId === doc.id
          const review = `trash-restore-review-${doc.id}`
          const heading = `${review}-title`
          return <List.Item className="trash-document-row" onKeyDown={expanded ? dismissRestoreReviewOnEscape : undefined}>
            <List.Item.Meta title={doc.title} description={<div className="trash-document-meta"><span>文档 #{doc.id}</span>
              <span>删除时间：{doc.deletedAt}</span></div>} />
            <Button className="trash-restore-trigger" aria-label={`恢复文档 #${doc.id}：${doc.title}`}
              aria-expanded={expanded} aria-controls={expanded ? review : undefined} disabled={restoration.blocked}
              onClick={event => expanded ? cancelRestoreReview() : openRestoreReview(doc, event)}>恢复文档</Button>
            {expanded && <div id={review} role="group" aria-labelledby={heading} className="trash-restore-review">
              <div id={heading} className="trash-restore-heading">
                <strong>恢复「{doc.title}」？</strong><span>文档 #{doc.id}</span>
              </div>
              <p>恢复后，正文和版本会保留，原协作者将重新获得原来的权限。已清理的普通历史不会重建。</p>
              <div ref={restoreActions} className="trash-restore-buttons">
                {pending && <span role="status">正在恢复文档…</span>}
                <Button ref={cancelRestore} disabled={restoration.busy} onClick={cancelRestoreReview}>取消</Button>
                <Button type="primary" loading={pending} disabled={restoration.blocked && !pending}
                  onClick={event => restore(doc, event)}>确认恢复</Button>
              </div>
            </div>}
          </List.Item>
        }} />
        {listReady&&total>PAGE_SIZE&&<Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} responsive showLessItems
          disabled={loading||restoration.busy} onChange={setPage} />}
      </Card>
    </main>
  </Layout>
}
