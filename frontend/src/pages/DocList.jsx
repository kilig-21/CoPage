import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRightOutlined, CheckCircleOutlined, CloseCircleOutlined, CloseOutlined, DeleteOutlined, FileTextOutlined, MoreOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Dropdown, Input, Layout, List, Modal, Pagination, Tag, Tooltip } from 'antd'
import ListEmptyState from '../components/ListEmptyState'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'
import useDocumentReturnFocus, { useDocumentReturnTarget } from '../navigation/useDocumentReturnFocus'
import { usePageRequest } from '../auth/PageSessionContext'
import useBlankDocumentCreation from '../api/useBlankDocumentCreation'
import useReturnedDocument from '../api/useReturnedDocument'
import { requestFailureMessage } from '../api/requestError'
import useDocumentLifecycle from '../api/useDocumentLifecycle'
import DocumentLifecycleFeedback from '../components/DocumentLifecycleFeedback'
import DocumentUpdatedAt from '../components/DocumentUpdatedAt'
import DocumentListTitle from '../components/DocumentListTitle'
import ReturnedDocumentLink from '../components/ReturnedDocumentLink'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import WorkspaceSegments from '../components/WorkspaceSegments'
import SavePersonalTemplateModal from '../components/SavePersonalTemplateModal'
import CollaboratorModal from '../components/CollaboratorModal'
import ImportModal from '../components/ImportModal'
import CopyModal from '../components/CopyModal'
import RenameModal from '../components/RenameModal'
import PendingCopies from '../components/PendingCopies'
import PendingDocumentCreations from '../components/PendingDocumentCreations'
import { focusDialogControl } from '../components/dialogFocus'

const PAGE_SIZE = 20

export default function DocList() {
  const { message } = App.useApp()
  const request = usePageRequest()
  const [managing, setManaging] = useState(null)
  const [copying, setCopying] = useState(null)
  const navigate = useNavigate()
  const location = useLocation()
  const returnTarget = useDocumentReturnTarget(location)
  const sourcePath = location.pathname + location.search + location.hash
  const [docs, setDocs] = useState([])
  const [total, setTotal] = useState(0)
  const [searchParams, setSearchParams] = useSearchParams()
  const keyword = (searchParams.get('keyword') || '').slice(0, 200).trim()
  const rawScope = searchParams.get('scope')
  const scope = ['owned', 'shared'].includes(rawScope) ? rawScope : 'all'
  const rawPage = Number(searchParams.get('page') || 1)
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000 ? rawPage : 1
  const returnedFilter = returnTarget?.documentTitleFilterDraft ?? keyword
  const [filterFieldState, setFilterFieldState] = useState(() => ({ keyword, value: returnedFilter }))
  if (filterFieldState.keyword !== keyword) setFilterFieldState({ keyword, value: returnedFilter })
  const filter = filterFieldState.value
  const hasFilterDraft = filter !== keyword
  const { creating, activeCreationKey, createBlankDocument, openCreatedDocument, creationIdentity } =
    useBlankDocumentCreation({ documentTitleFilterDraft: hasFilterDraft ? filter : undefined })
  const documentState = docId => ({
    resumeDocumentReading: docId,
    ...(hasFilterDraft ? { documentTitleFilterDraft: filter } : {}),
  })
  const filterField = useRef(null)
  const scopeParams = scope === 'all' ? {} : { scope }
  const correctionState = useRef(null)
  correctionState.current = returnTarget?.createdDocumentId ? returnTarget : null
  const setPage = useCallback((next, replace = false) => {
    const params = { ...(scope === 'all' ? {} : { scope }), ...(keyword ? { keyword } : {}), page: String(next) }
    setSearchParams(params, { replace, state: replace ? correctionState.current : null })
  }, [scope, keyword, setSearchParams])
  function setFilter(value) {
    setFilterFieldState({ keyword, value })
  }
  function applyFilter(value) {
    const next = value.trim()
    setFilter(next)
    setSearchParams({ ...scopeParams, ...(next ? { keyword: next } : {}) })
  }
  const applyScope = next => setSearchParams({ ...(next === 'all' ? {} : { scope: next }), ...(keyword ? { keyword } : {}) })
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [renameResult, setRenameResult] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [importing, setImporting] = useState(false)
  const [activeImportKey, setActiveImportKey] = useState(null)
  const [savingTemplate, setSavingTemplate] = useState(null)
  const [templatePendingName, setTemplatePendingName] = useState(null)
  const [loadedFrom, setLoadedFrom] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const rowMenuTriggers = useRef(new Map())
  const renameOrigin = useRef(null)
  const renameFeedback = useRef(null)
  const openRenamedDocument = useRef(null)
  const deleteOrigin = useRef(null)
  const cancelDelete = useRef(null)
  const deleteFeedback = useRef(null)
  const listRegion = useRef(null)
  const listKey = JSON.stringify([page, keyword, scope, refresh])
  const listReady = loadedFrom === listKey && !loading && !loadError
  const reading = loading || (loadedFrom !== listKey && !loadError)
  const createdId = returnTarget?.createdDocumentId
  const returned = useReturnedDocument(listReady && createdId === returnTarget?.returnDocumentId ? docs : null, createdId)
  useDocumentReturnFocus(listReady && returned?.status !== 'loading' && returned?.status !== 'failed')
  const deletion = useDocumentLifecycle({ operation: 'delete', ready: listReady,
    onConfirmed: () => setRefresh(value => value + 1) })

  function openPage(next) {
    if (next === page) return
    focusWorkspaceRegion(listRegion.current)
    setPage(next)
  }
  function retryList() {
    focusWorkspaceRegion(listRegion.current)
    setRefresh(value => value + 1)
  }

  function clearFilter() {
    applyFilter('')
    filterField.current?.focus()
  }

  function startRename(doc) {
    renameOrigin.current = rowMenuTriggers.current.get(doc.id)
    setRenameResult(null)
    setEditing(doc)
  }

  function closeRename() {
    setEditing(null)
    const origin = renameOrigin.current
    renameOrigin.current = null
    if (!origin) return
    requestAnimationFrame(() => {
      if (origin.isConnected) origin.focus({ preventScroll: true })
      else focusWorkspaceRegion(listRegion.current)
    })
  }

  function confirmRename(data) {
    renameOrigin.current = null
    setRenameResult(data)
    setRefresh(value => value + 1)
  }

  useLayoutEffect(() => {
    const feedback = renameFeedback.current
    const link = openRenamedDocument.current
    if (!renameResult || !feedback || !link) return
    const { top, bottom } = feedback.getBoundingClientRect()
    const headerBottom = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom ?? 0
    if (top < headerBottom + 4 || bottom > window.innerHeight - 4) focusWorkspaceRegion(link, feedback)
    else link.focus({ preventScroll: true })
  }, [renameResult])

  useEffect(() => { setRenameResult(null) }, [keyword, scope])

  function onDeleteDialogChange(open) {
    if (open) {
      focusDialogControl(cancelDelete.current)
      return
    }
    const origin = deleteOrigin.current
    if (!origin) return
    deleteOrigin.current = null
    const feedback = deleteFeedback.current?.firstElementChild ? deleteFeedback.current : null
    if (origin.submitted && feedback) focusWorkspaceRegion(feedback)
    else if (origin.trigger?.isConnected && !origin.trigger.disabled) origin.trigger.focus({ preventScroll: true })
    else focusWorkspaceRegion(feedback ?? listRegion.current)
  }

  async function confirmDeletion() {
    if (!deleteTarget || deletion.blocked) return
    if (deleteOrigin.current) deleteOrigin.current.submitted = true
    await deletion.run(deleteTarget)
    setDeleteTarget(null)
  }

  useEffect(() => {
    setCopying(null); setImporting(false); setSavingTemplate(null); setDeleteTarget(null); setEditing(null)
    renameOrigin.current = null
  }, [location.key])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    setDocs([]); setTotal(0)
    request.get('/doc/list', { params: { page, size: PAGE_SIZE, keyword, scope }, signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return
        const lastPage = Math.max(1, Math.ceil(response.data.total / PAGE_SIZE))
        if (page > lastPage) { setPage(lastPage, true); return }
        setDocs(response.data.list)
        setTotal(response.data.total)
        setLoadedFrom(listKey)
      })
      .catch((error) => {
        if (!controller.signal.aborted) { setDocs([]); setTotal(0); setLoadError(requestFailureMessage(error, '文档列表加载失败')) }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [page, keyword, scope, listKey, request, setPage])

  return (
    <Layout className="app-shell">
      <WorkspaceHeader title="我的文档" />
      <main id="workspace-main" tabIndex={-1} className="content-wrap document-library">
        <WorkspacePageHeading title="我的文档">
          <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} loading={creating} aria-busy={creating} onClick={createBlankDocument}>新建文档</Button>
        </WorkspacePageHeading>
        <PendingCopies onCreated={data => navigate(documentHref(data.id, sourcePath))} />
        <PendingDocumentCreations expectedIdentity={creationIdentity} disabled={creating}
          activeCreationKeys={[activeCreationKey, activeImportKey]} onCreated={openCreatedDocument} />
        <div className="document-library-toolbar">
          <WorkspaceSegments label="文档分类" value={scope} disabled={deletion.busy} onChange={applyScope}
            options={[{ label: '全部', value: 'all' }, { label: '我创建', value: 'owned' }, { label: '与我协作', value: 'shared' }]} />
          <div className="document-library-tools">
            <Button type="text" onClick={() => setImporting(true)}>导入文档</Button>
            <Button type="text" onClick={() => navigate('/templates')}>从模板新建</Button>
            <Tooltip title="刷新文档列表"><Button type="text" icon={<ReloadOutlined aria-hidden="true" />}
              aria-label="刷新文档列表" disabled={loading || deletion.busy} onClick={() => setRefresh(value => value + 1)} /></Tooltip>
          </div>
        </div>
        <Input.Search ref={filterField} className="search-box cp-secondary-search" aria-label="按文档标题筛选" placeholder="按标题筛选当前分类"
          maxLength={200} value={filter} disabled={deletion.busy} allowClear={{ clearIcon: <CloseCircleOutlined aria-label="清除标题输入" /> }} enterButton="筛选"
          onChange={event => setFilter(event.target.value)} onSearch={applyFilter} />
        {(keyword || hasFilterDraft) && <div className="filter-summary">
          <span>{keyword ? `标题包含“${keyword}”` : '当前未按标题筛选'}</span>
          {keyword && <Button type="link" disabled={deletion.busy} onClick={clearFilter}>清除筛选</Button>}
          {hasFilterDraft && <span role="status" className="document-library-filter-draft">输入尚未提交</span>}
        </div>}
        {templatePendingName && <Alert type="warning" showIcon message="模板保存结果未确认，请先核对我的模板，再决定是否重试。"
          action={<Button onClick={() => navigate('/templates?' + new URLSearchParams({ source: 'personal', keyword: templatePendingName }).toString())}>核对我的模板</Button>} />}
        {renameResult && <section ref={renameFeedback} className="document-rename-feedback" aria-label="重命名结果">
          <div id="renamed-document-title" className="document-rename-message" role="status">
            <CheckCircleOutlined aria-hidden="true" />
            <span>已重命名为 <strong>{renameResult.title}</strong></span>
          </div>
          <Link ref={openRenamedDocument} className="document-rename-open" to={documentHref(renameResult.id, sourcePath)}
            state={documentState(renameResult.id)} aria-describedby="renamed-document-title">打开文档</Link>
          <Button type="text" className="document-rename-dismiss" aria-label="关闭重命名提示" icon={<CloseOutlined aria-hidden="true" />}
            onClick={() => { setRenameResult(null); focusWorkspaceRegion(listRegion.current) }} />
        </section>}
        {returned?.status === 'loading' && <p role="status">正在核对刚建的文档…</p>}
        {returned?.status === 'unavailable' && <p role="status">刚建的文档已移入回收站或无法访问。</p>}
        {returned?.status === 'failed' && <Alert type="warning" showIcon
          message={returned.checking ? '正在核对刚建的文档…' : '暂时无法核对刚建的文档'}
          action={<Button loading={returned.checking} aria-busy={returned.checking} onClick={returned.retry}>重试核对</Button>} />}
        {returned?.status === 'visible' && <ReturnedDocumentLink docId={createdId} title={returned.title}
          label="打开刚建的文档" sourcePath={sourcePath} state={{ ...documentState(createdId), createdDocumentId: createdId }} />}
        <div ref={deleteFeedback} tabIndex={-1} className="document-delete-feedback">
          <DocumentLifecycleFeedback lifecycle={deletion} returnTo={sourcePath} />
        </div>
        <Card ref={listRegion} tabIndex={-1} className="doc-list-card" role="region" aria-label="文档列表" aria-busy={reading}>
          {loadError && <Alert type="error" showIcon message={loadError}
            action={<Button disabled={reading} onClick={retryList}>重试文档列表</Button>} />}
          <List
            rowKey="id"
            loading={{ spinning: reading, tip: '正在加载…' }}
            dataSource={listReady ? docs : []}
            locale={{ emptyText: loadError ? '列表暂不可用' : <ListEmptyState description={keyword ? '没有匹配的标题，试试其他关键词' : scope === 'shared' ? '还没有共享给你的文档，请文档所有者添加你为协作者' : '还没有文档，先新建一篇吧'} /> }}
            renderItem={doc => {
              const contextId = `library-document-meta-${doc.id}`
              return <List.Item actions={[
                <Dropdown key="more" trigger={['click']} autoFocus menu={{ items: [
                  { key: 'copy', label: '创建副本', onClick: () => setCopying(doc) },
                  { key: 'template', label: '保存为模板', disabled: Boolean(templatePendingName), onClick: () => setSavingTemplate(doc) },
                  ...(doc.permission === 2 ? [{ key: 'rename', label: '重命名', onClick: () => startRename(doc) }] : []),
                  ...(doc.isOwner ? [
                    { key: 'members', label: '协作者管理', onClick: () => setManaging(doc) },
                    { type: 'divider' },
                    { key: 'trash', label: '移入回收站', danger: true, disabled: deletion.blocked,
                      icon: <DeleteOutlined aria-hidden="true" />, onClick: () => {
                        deleteOrigin.current = { trigger: rowMenuTriggers.current.get(doc.id), submitted: false }
                        setDeleteTarget(doc)
                      } },
                  ] : []),
                ] }}>
                  <Button type="text" icon={<MoreOutlined aria-hidden="true" />} disabled={loading || deletion.busy}
                    ref={node => { if (node) rowMenuTriggers.current.set(doc.id, node); else rowMenuTriggers.current.delete(doc.id) }}
                    aria-label={'更多操作：' + doc.title} aria-describedby={contextId}><span className="doc-list-action-label">更多</span></Button>
                </Dropdown>,
              ]}>
                <List.Item.Meta avatar={<FileTextOutlined className="doc-icon" aria-hidden="true" />}
                  title={<Link to={documentHref(doc.id, sourcePath)} state={documentState(doc.id)} data-document-id={doc.id} aria-describedby={contextId}>
                    <DocumentListTitle title={doc.title} /><ArrowRightOutlined aria-hidden="true" /></Link>}
                  description={<div id={contextId} className="doc-list-metadata"><Tag>{doc.isOwner ? '我创建的' : doc.permission === 2 ? '可编辑' : '只读'}</Tag>
                    <span className="doc-list-document-id">文档 #{doc.id}</span>
                    {!doc.isOwner && <span>{typeof doc.ownerName === 'string' && doc.ownerName.trim() ? doc.ownerName
                      : Number.isSafeInteger(doc.ownerId) && doc.ownerId > 0 ? '用户 #' + doc.ownerId : '所有者暂不可用'}</span>}
                    <DocumentUpdatedAt value={doc.updateTime} /></div>} />
              </List.Item>
            }}
          />
          {listReady && total > PAGE_SIZE && <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false}
            disabled={deletion.busy} onChange={openPage} />}
        </Card>
      </main>
      <Modal open={Boolean(deleteTarget)} title="移入回收站？" width={440} className="document-delete-modal"
        maskClosable={false} keyboard={!deletion.busy} closable={!deletion.busy} focusTriggerAfterClose={false}
        transitionName="" maskTransitionName="" afterOpenChange={onDeleteDialogChange}
        onCancel={() => { if (!deletion.busy) setDeleteTarget(null) }} onOk={confirmDeletion}
        okText={deletion.busy ? '正在移入…' : '移入回收站'} cancelText="取消" confirmLoading={deletion.busy}
        cancelButtonProps={{ ref: cancelDelete, disabled: deletion.busy }}
        okButtonProps={{ danger: true, disabled: deletion.blocked && !deletion.busy }}>
        {deleteTarget && <div className="document-delete-target">
          <strong>{deleteTarget.title}</strong><span>文档 #{deleteTarget.id}</span>
        </div>}
        <p className="document-delete-effect">协作者将停止访问，你可以在回收站恢复。</p>
      </Modal>
      {savingTemplate && <SavePersonalTemplateModal key={savingTemplate.id} doc={savingTemplate} onClose={() => setSavingTemplate(null)} onUncertain={setTemplatePendingName}
        onSaved={data => { message.success('已保存服务端版本 ' + data.sourceRevision + ' 的个人模板'); navigate('/templates?' + new URLSearchParams({ source: 'personal', keyword: data.name }).toString()) }}
        onReview={name => navigate('/templates?' + new URLSearchParams({ source: 'personal', keyword: name }).toString())} />}
      {copying && <CopyModal doc={copying} onClose={() => setCopying(null)}
        onCreated={data => { message.success('已创建服务端版本 ' + data.sourceRevision + ' 的副本'); navigate(documentHref(data.id, sourcePath)) }} />}
      {managing && <CollaboratorModal doc={managing} onClose={() => setManaging(null)} />}
      {importing && <ImportModal scopeKey={location.key} expectedIdentity={creationIdentity} onActiveCreationChange={setActiveImportKey}
        onClose={() => setImporting(false)} onCreated={id => navigate(documentHref(id, sourcePath))}
        onReview={title => { setImporting(false); setSearchParams({ scope: 'owned', ...(title ? { keyword: title } : {}) }); setRefresh(value => value + 1) }} />}
      {editing && <RenameModal doc={editing} onClose={closeRename} onSaved={confirmRename} />}
    </Layout>
  )
}
