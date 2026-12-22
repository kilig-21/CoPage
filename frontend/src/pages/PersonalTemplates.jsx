import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Input, Layout, List, Modal, Pagination, Popconfirm, Radio, Space, Tag, Tooltip, Typography } from 'antd'
import ListEmptyState from '../components/ListEmptyState'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import { focusWorkspaceListAction } from '../navigation/focusWorkspaceRegion'
import { usePageSession } from '../auth/PageSessionContext'
import createDocument from '../api/createDocument'
import { useCreationTrackingWarning } from '../components/useCreationTrackingWarning'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import WorkspaceSegments from '../components/WorkspaceSegments'
import LazyTemplatePreview from '../components/LazyTemplatePreview'
import TemplateDocumentTitle from '../components/TemplateDocumentTitle'
import { useDialogEscapeFallback } from '../components/dialogFocus'
import { templateCategories as categories } from '../templates/categories'

const SIZE = 20

function restoreActionFocus(trigger) {
  requestAnimationFrame(() => {
    if (trigger?.isConnected && document.activeElement === document.body) trigger.focus({ preventScroll: true })
  })
}
export default function PersonalTemplates() {
  const warnTracking = useCreationTrackingWarning()
  const pageSession = usePageSession()
  const request = pageSession.request
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const sourcePath = location.pathname + location.search + location.hash
  const creationIdentity = useRef(pageSession.identity)
  const navigate = useNavigate()
  const category = Object.hasOwn(categories, params.get('category')) ? params.get('category') : 'all'
  const keyword = (params.get('keyword') || '').slice(0, 200).trim()
  const rawPage = Number(params.get('page'))
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1
  const [input, setInput] = useState(keyword)
  const [listing, setListing] = useState(null)
  const data = listing?.key === location.key ? listing.data : null
  const emptyLibrary = data?.usage.count === 0
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [detailRefresh, setDetailRefresh] = useState(0)
  const [editing, setEditing] = useState(null)
  const [title, setTitle] = useState('')
  const createForm = useId()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(null)
  const mutation = useRef(null)
  const instance = useRef(null)
  const selection = useRef(null)
  const detailRequest = useRef(null)
  const feedbackRef = useRef(null)
  const previewTrigger = useRef(null)
  const deleteTrigger = useRef(null)
  const savedLabel = useId()
  const savedPreview = useRef(null), handledSave = useRef(false)
  const requestedId = location.state?.savedTemplateId
  const savedId = Number.isSafeInteger(requestedId) && requestedId > 0 ? requestedId : null
  const savedTemplate = savedId && data?.list.find(template => template.id === savedId)
  function closeTemplate() {
    previewTrigger.current = null
    selection.current = null
    detailRequest.current?.abort(); detailRequest.current = null
    setSelected(null); setEditing(null); setDetail(null); setDetailError(''); setDetailLoading(false); setTitle('')
  }
  function dismissTemplate() {
    if (busy || mutation.current) return
    const trigger = previewTrigger.current
    closeTemplate()
    restoreActionFocus(trigger)
  }
  useDialogEscapeFallback(dismissTemplate, () => Boolean(selected) && !busy && !mutation.current, previewTrigger)
  useEffect(() => {
    if (instance.current) {
      setUncertain({ kind: 'instance', ...instance.current })
      setError('创建结果未确认，可安全重试本次创建，或先核对我的文档。')
    }
    mutation.current?.abort(); mutation.current = null; setBusy(false); closeTemplate()
    return () => mutation.current?.abort()
  }, [location.key])
  useEffect(() => setInput(keyword), [keyword])
  const filter = (nextCategory, nextKeyword, nextPage = 1) => setParams({ source: 'personal',
    ...(nextCategory !== 'all' ? { category: nextCategory } : {}), ...(nextKeyword ? { keyword: nextKeyword } : {}),
    ...(nextPage > 1 ? { page: String(nextPage) } : {}) })
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setListing(null); setLoadError('')
    request.get('/personal-templates', { params: { category, keyword, page, size: SIZE }, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return
        const last = Math.max(1, Math.ceil(data.total / SIZE))
        if (page > last) { setParams(current => { const next = new URLSearchParams(current); next.set('page', String(last)); return next }, { replace: true }); return }
        setListing({ key: location.key, data }); setUncertain(current => current?.kind === 'instance' ? current : null)
        if (!instance.current) setError('')
      }).catch(failure => { if (!controller.signal.aborted) setLoadError([400, 403, 404].includes(failure?.code) ? failure.message : '个人模板未能加载，请重试。') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [category, keyword, page, refresh, request, setParams, location.key])
  useEffect(() => {
    const controller = new AbortController()
    const session = selected?.session
    detailRequest.current = controller
    const current = () => !controller.signal.aborted && detailRequest.current === controller &&
      session && selection.current === session
    setDetail(null); setDetailError(''); setDetailLoading(Boolean(session && selection.current === session))
    if (session && selection.current === session) request.get('/personal-templates/' + session.templateId, { signal: controller.signal })
      .then(({ data }) => {
        if (!current()) return
        if (data?.id !== session.templateId || !Number.isSafeInteger(data.version) || data.version <= 0 ||
            typeof data.name !== 'string' || typeof data.description !== 'string' || !Object.hasOwn(categories, data.category))
          throw new Error('模板响应与当前选择不一致，请重新读取。')
        setDetail(data)
        // 仅本次打开的首次成功读取初始化标题；重读不替换用户输入或原创建目标。
        if (!session.titleInitialized) {
          session.titleInitialized = true
          if (!instance.current) setTitle(data.name)
        }
      })
      .catch(failure => {
        if (!current()) return
        if (failure?.code === 404) setDetailError('找不到这份模板，可能已被删除。请关闭后刷新模板列表。')
        else setDetailError([400, 403].includes(failure?.code) || failure.message === '模板响应与当前选择不一致，请重新读取。'
          ? failure.message : '模板内容未能加载，请重新读取。')
      })
      .finally(() => { if (current()) setDetailLoading(false) })
    return () => { controller.abort(); if (detailRequest.current === controller) detailRequest.current = null }
  }, [selected?.session, detailRefresh, request])
  const currentDetail = selected?.session === selection.current && detail?.id === selected?.id ? detail : null
  const detailReady = Boolean(currentDetail && !detailLoading && !detailError)
  const currentEditing = editing?.session === selected?.session && editing?.templateId === selected?.id ? editing : null
  const changedVersion = Boolean(currentEditing && currentDetail && currentEditing.version !== currentDetail.version)
  const ready = Boolean(data && !loading && !busy && !uncertain)
  useLayoutEffect(() => { handledSave.current = false }, [location.key])
  useLayoutEffect(() => {
    if (!ready || !savedId || handledSave.current) return
    handledSave.current = true
    const button = savedPreview.current
    if (!button) return
    const main = document.getElementById('workspace-main')
    const active = document.activeElement
    if (active !== document.body && active !== main && active !== main?.querySelector('h1')) return
    focusWorkspaceListAction(button)
  }, [location.key, ready, savedId])
  useLayoutEffect(() => {
    if (error || detailError || changedVersion) {
      const body = feedbackRef.current?.closest('.ant-modal-body')
      if (body) body.scrollTop = 0
    }
  }, [error, detailError, changedVersion, selected?.session])
  async function mutate(kind, action, onSuccess, reviewTarget) {
    const confirming = kind === 'instance' && uncertain?.kind === 'instance' && instance.current
    if (mutation.current || !(kind === 'instance' ? !busy && (!uncertain || confirming) && (confirming || (data && !loading)) : ready)) return
    const controller = new AbortController(); mutation.current = controller
    if (kind === 'instance') instance.current = reviewTarget
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await action(controller.signal)
      if (!controller.signal.aborted) {
        if (kind === 'instance') warnTracking(result)
        instance.current = null
        onSuccess(result.data)
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        const rejected = [400, 401, 403, 404].includes(failure?.code)
        if (rejected) instance.current = null
        setUncertain(rejected ? null : { kind, ...(typeof reviewTarget === 'string' ? { title: reviewTarget } : reviewTarget) })
        setError(rejected ? failure.message : kind === 'instance' ? '创建结果未确认，可安全重试本次创建，或先核对我的文档。' : '操作结果未确认，请核对当前模板列表，再决定是否重试。')
      }
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const review = () => {
    if (uncertain?.kind === 'instance') navigate('/docs?' + new URLSearchParams({ scope: 'owned', keyword: uncertain.title }).toString())
    else { closeTemplate(); filter(uncertain?.category || 'all', uncertain?.name || ''); setRefresh(n => n + 1) }
  }
  const createInstance = target => {
    if (!target) return
    mutate('instance', signal => createDocument('/personal-templates/' + target.templateId + '/documents',
      { title: target.title, expectedVersion: target.expectedVersion }, { signal, expectedIdentity: creationIdentity.current }),
      result => navigate(documentHref(result.id, sourcePath)), target)
  }
  const retryInstance = () => createInstance(instance.current)
  const canCreate = Boolean(detailReady && data && !loading && (!uncertain || uncertain.kind === 'instance') && title.trim())
  function submitInstance() {
    if (!canCreate || selection.current !== selected.session) return
    createInstance(instance.current || { templateId: currentDetail.id, title: title.trim(), expectedVersion: currentDetail.version })
  }
  const open = (template, trigger) => {
    previewTrigger.current = trigger
    detailRequest.current?.abort(); detailRequest.current = null
    const session = { templateId: template.id, titleInitialized: false }
    selection.current = session
    setSelected({ ...template, session }); setEditing(null); setDetail(null); setDetailError(''); setDetailLoading(true); setTitle(''); setError('')
  }
  const reread = () => {
    if (busy || detailLoading || selection.current !== selected?.session) return
    detailRequest.current?.abort(); detailRequest.current = null
    setDetail(null); setDetailError(''); setDetailLoading(true); setDetailRefresh(n => n + 1)
  }
  function refreshLibrary() {
    if (!busy && !loading) setRefresh(value => value + 1)
  }
  return <Layout className="app-shell">
    <WorkspaceHeader title="我的模板" guideSection="templates" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap template-center personal-template-page">
      <WorkspacePageHeading title="我的模板">
        <Button type="text" onClick={() => navigate('/templates')}>内置模板</Button>
        <Tooltip title="刷新个人模板">
          <Button type="text" className="personal-template-refresh" icon={<ReloadOutlined aria-hidden="true" />}
            aria-label="刷新个人模板" aria-disabled={busy || loading} onClick={refreshLibrary} />
        </Tooltip>
      </WorkspacePageHeading>
      {loadError && <Alert type="error" showIcon message={loadError} action={<Button disabled={busy || loading} onClick={refreshLibrary}>重试读取</Button>} />}
      {error && <Alert className="creation-review-alert" type={uncertain ? 'warning' : 'error'} showIcon message={error}
        description={uncertain?.kind === 'instance' ? '待确认文档：' + uncertain.title : undefined}
        action={<Space wrap>
          {uncertain?.kind === 'instance' && !selected && <Button disabled={busy} loading={busy} onClick={retryInstance}>重试本次创建</Button>}
          <Button disabled={busy || loading} onClick={uncertain ? review : () => setRefresh(n => n + 1)}>{uncertain?.kind === 'instance' ? '核对我的文档' : uncertain ? '核对模板列表' : '重试读取'}</Button>
        </Space>} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      {savedId && data && !savedTemplate && <Alert type="info" className="creation-review-alert" showIcon
        message={`当前页未列出刚保存的模板 #${savedId}。`}
        action={!emptyLibrary && <Button ref={savedPreview} disabled={!ready} aria-label={`按编号查看模板 #${savedId}`}
          onClick={event => open({ id: savedId, name: keyword }, event.currentTarget)}>按编号查看</Button>} />}
      {!emptyLibrary && <div className="personal-template-controls">
        <WorkspaceSegments label="个人模板分类" value={category} disabled={busy}
          options={[{ value: 'all', label: '全部' }, ...Object.entries(categories).map(([value, label]) => ({ value, label }))]} onChange={value => filter(value, keyword)} />
        <Input.Search className="personal-template-search cp-secondary-search" aria-label="筛选个人模板" value={input} maxLength={200} disabled={busy} placeholder="搜索模板名称或说明"
          onChange={e => setInput(e.target.value)} onSearch={value => filter(category, value.trim())} enterButton="筛选" />
        <div className="personal-template-summary">
          {data && <span role="status">已保存 {data.usage.count} / {data.countLimit} 份 · 模板正文 {(data.usage.bytes / 1024 / 1024).toFixed(2)} / {(data.byteLimit / 1024 / 1024).toFixed(0)} MiB</span>}
          {(category !== 'all' || keyword) && <Button type="link" disabled={busy} onClick={() => filter('all', '')}>清除筛选</Button>}
        </div>
      </div>}
      <Card title={emptyLibrary ? '还没有个人模板' : undefined} className="personal-template-list"
        role="region" aria-label="个人模板列表" aria-busy={loading}>
        <List rowKey="id" loading={{ spinning: loading, tip: '正在加载…' }} dataSource={data?.list || []}
        locale={{ emptyText: !data ? '列表暂不可用' : emptyLibrary ? (
          <ListEmptyState description="在文档列表的「更多」中选择「保存为模板」，下次可用它创建独立文档。">
            <Button type="primary" className="personal-template-start" onClick={() => navigate('/docs')}>去我的文档</Button>
          </ListEmptyState>
        ) : <ListEmptyState description="没有匹配的个人模板" /> }}
        renderItem={template => {
          const reference = `模板 #${template.id}`
          const target = `「${template.name}」（${reference}）`
          return <List.Item actions={[
            <Button key="open" ref={template === savedTemplate ? savedPreview : null}
              aria-describedby={template === savedTemplate ? savedLabel : undefined}
              aria-label={'预览并使用' + target} disabled={!ready}
              onClick={event => open(template, event.currentTarget)}>预览并使用</Button>,
            <Popconfirm key="delete" overlayClassName="document-action-confirm" title={'删除模板“' + template.name + '”？'}
              description={<><strong>{reference}</strong><div>删除后无法恢复此模板，并释放模板容量。来源及已创建的文档保留。</div></>}
              disabled={!ready} okText="删除模板" okButtonProps={{ danger: true }}
              onCancel={() => deleteTrigger.current?.focus({ preventScroll: true })}
              onConfirm={() => mutate('delete', signal => request.delete('/personal-templates/' + template.id, { signal, params: { expectedVersion: template.version } }), () => {
                closeTemplate(); setNotice(`${reference} 已删除，原文档保留`)
                if (template.id === savedId) navigate(sourcePath, { replace: true })
                else setRefresh(n => n + 1)
              }, { name: template.name, category: template.category })}>
              <Button type="text" aria-label={'删除模板' + target} disabled={!ready} danger
                onClick={event => { deleteTrigger.current = event.currentTarget }}>删除模板</Button></Popconfirm>,
          ]}><List.Item.Meta title={template.name} description={<div className="personal-template-meta">
            {template === savedTemplate && <Tag id={savedLabel} color="blue">本次保存</Tag>}
            <Tag>{categories[template.category]}</Tag><span>{reference}</span><span>{template.updateTime}</span>
            {template.description && <span>{template.description}</span>}
          </div>} /></List.Item>
        }} />
        {data?.total > SIZE && <Pagination current={page} total={data.total} pageSize={SIZE} showSizeChanger={false} disabled={!ready} onChange={next => filter(category, keyword, next)} />}
      </Card>
    </main>
    {selected && <Modal open title={(currentEditing ? '修改模板资料：' : '使用模板：') + (currentDetail?.name || selected.name)} className="personal-template-modal" width={720}
      closable={!busy} maskClosable={!busy} keyboard={!busy} onCancel={dismissTemplate}
      footer={[
        <Button key="close" disabled={busy} onClick={dismissTemplate}>关闭</Button>,
        uncertain && <Button key="review" disabled={busy} onClick={review}>{uncertain.kind === 'instance' ? '核对我的文档' : '核对模板列表'}</Button>,
        currentDetail && !currentEditing && <Button key="edit" disabled={!ready || !detailReady} onClick={() => {
          if (!detailReady || !ready || selection.current !== selected.session) return
          setEditing({ templateId: currentDetail.id, session: selected.session, name: currentDetail.name,
            description: currentDetail.description, category: currentDetail.category, version: currentDetail.version })
        }}>修改资料</Button>,
        currentDetail && !currentEditing && <Button key="create" type="primary" htmlType="submit" form={createForm}
          loading={busy} aria-busy={busy} disabled={!canCreate}>{busy ? '正在创建…' : uncertain?.kind === 'instance' ? '重试本次创建' : '创建文档'}</Button>,
        currentEditing && <Button key="save" type="primary" loading={busy} disabled={!ready || !detailReady || changedVersion || !currentEditing.name.trim()}
          onClick={() => {
            if (!ready || !detailReady || changedVersion || selection.current !== currentEditing.session) return
            const draft = currentEditing
            mutate('update', signal => request.put('/personal-templates/' + draft.templateId, { name: draft.name.trim(), description: draft.description.trim(), category: draft.category, expectedVersion: draft.version }, { signal }), () => { closeTemplate(); setNotice('模板资料已保存'); filter(draft.category, draft.name.trim()); setRefresh(n => n + 1) }, { name: draft.name.trim(), category: draft.category })
          }}>保存资料</Button>,
      ]}>
      <div ref={feedbackRef} />
      <Typography.Paragraph className="template-target-reference" type="secondary">模板 #{selected.id}</Typography.Paragraph>
      {error && <Alert type={uncertain ? 'warning' : 'error'} showIcon message={error} />}
      {detailError && <Alert className="template-detail-notice" type="error" showIcon message={detailError} />}
      <Button disabled={busy} loading={detailLoading} aria-disabled={detailLoading || undefined} onClick={reread}>重新读取模板</Button>
      {changedVersion && <Alert className="template-detail-notice" type="warning" showIcon message="模板资料已变化，当前修改仍保留。请先复制要保留的输入，再关闭并重新打开模板，按最新资料修改。" />}
      {detailLoading && <Typography.Paragraph role="status">正在读取模板内容…</Typography.Paragraph>}
      {!currentEditing && selected.session.titleInitialized && <>
        <Typography.Paragraph>模板保留保存时的正文，不会随来源文档变化；每次使用都创建独立文档，初始内容作为版本0保留。</Typography.Paragraph>
        <TemplateDocumentTitle formId={createForm} label="个人模板新文档标题" title={title} onChange={setTitle}
          busy={busy} uncertain={Boolean(uncertain)} onCreate={submitInstance} />
        {currentDetail && <LazyTemplatePreview content={currentDetail.content} label="个人模板预览" />}
      </>}
      {currentEditing && <>
        <Typography.Paragraph>修改名称、用途和说明；模板正文保持不变。</Typography.Paragraph>
        <Input aria-label="修改个人模板名称" maxLength={200} value={editing.name} disabled={busy || Boolean(uncertain)} onChange={e => setEditing(current => ({ ...current, name: e.target.value }))} />
        <Radio.Group className="template-filters" aria-label="修改个人模板用途" value={editing.category} disabled={busy || Boolean(uncertain)}
          options={Object.entries(categories).map(([value, label]) => ({ value, label }))} onChange={e => setEditing(current => ({ ...current, category: e.target.value }))} />
        <Input.TextArea aria-label="修改个人模板说明" maxLength={300} rows={3} showCount value={editing.description} disabled={busy || Boolean(uncertain)} onChange={e => setEditing(current => ({ ...current, description: e.target.value }))} />
      </>}
    </Modal>}
  </Layout>
}
