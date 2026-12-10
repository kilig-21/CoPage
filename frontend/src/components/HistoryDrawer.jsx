import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftOutlined, ArrowRightOutlined } from '@ant-design/icons'
import { Alert, Button, Drawer, Input, List, Modal, Space, Spin, Tag, Typography } from 'antd'
import { usePageRequest } from '../auth/PageSessionContext'
import DocumentPreview from './DocumentPreview'
import useHistoryRestore from '../api/useHistoryRestore'
import { previewScrollBehavior } from '../navigation/motion'

const rejectedCodes = new Set([400, 401, 403, 404, 40901, 40902, 40903, 40904])
const mutationError = (error, uncertain) => rejectedCodes.has(error?.code)
  ? error.message || '请求被拒绝，请核对后重试' : uncertain

export default function HistoryDrawer({ docId, isOwner, canRestore, onClose }) {
  const request = usePageRequest()
  const [modal, contextHolder] = Modal.useModal()
  const [storedHistory, setHistory] = useState(null)
  const historyContext = useRef(null)
  const [versions, setVersions] = useState([])
  const [previewSelection, setPreviewSelection] = useState(null)
  const selected = previewSelection?.revision ?? null
  const [storedPreview, setPreview] = useState(null)
  const previewContext = useRef(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const versionList = useRef(null)
  const listRefreshControl = useRef(null)
  const previewRegion = useRef(null)
  const previewActions = useRef(null)
  const restoreFeedbackRegion = useRef(null)
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [storedRetention, setRetention] = useState(null)
  const alive = useRef(true)
  const selectionRequest = useRef(0)
  const requests = useRef(new Set())
  const listRequest = useRef(null)
  const previewRequest = useRef(null)
  const mutation = useRef(null)
  const ownerRef = useRef(isOwner)
  ownerRef.current = isOwner
  const restoreOperation = useHistoryRestore(docId, isOwner, canRestore, () => load())
  const { captureContext, isCurrent, config: restoreConfig } = restoreOperation
  const history = restoreOperation.isCurrent(historyContext.current) ? storedHistory : null
  const preview = restoreOperation.isCurrent(previewContext.current) ? storedPreview : null
  const retention = history ? storedRetention : null
  const writing = busy || restoreOperation.busy
  const restoreError = restoreOperation.error
  const restoreNotice = restoreOperation.notice?.message
  const restoreRequestId = restoreOperation.target?.requestId
  useLayoutEffect(() => {
    const region = previewRegion.current
    if (!previewSelection || !region) return
    const body = region.closest('.ant-drawer-body')?.getBoundingClientRect()
    const bounds = region.getBoundingClientRect()
    const besideList = versionList.current?.getBoundingClientRect().right <= bounds.left
    region.focus({ preventScroll: true })
    if (!besideList || !body || bounds.top < body.top || bounds.top + 120 > body.bottom) {
      region.scrollIntoView({ block: 'start', behavior: previewScrollBehavior() })
    }
  }, [previewSelection])
  useEffect(() => {
    if (!restoreError && !restoreNotice && !restoreRequestId) return
    const frame = requestAnimationFrame(() => {
      const action = previewActions.current
      const feedback = restoreFeedbackRegion.current
      const body = feedback?.closest('.ant-drawer-body')
      if (!action || !feedback || !body) return
      const bounds = action.getBoundingClientRect()
      const bodyBounds = body.getBoundingClientRect()
      // Only reveal a new result while the user is still beside its controls.
      // Keep keyboard focus and leave readers who have scrolled away in place.
      if (bounds.bottom > Math.max(0, bodyBounds.top) &&
          bounds.top < Math.min(window.innerHeight, bodyBounds.bottom)) {
        feedback.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [restoreError, restoreNotice, restoreRequestId])
  const base = `/doc/${docId}/history`
  const beginRequest = useCallback(() => {
    const context = captureContext()
    if (!context) return null
    const controller = new AbortController()
    controller.context = context
    requests.current.add(controller)
    return controller
  }, [captureContext])
  const isLive = useCallback(controller => alive.current && !controller.signal.aborted && isCurrent(controller.context), [isCurrent])
  const beginMutation = () => {
    if (!alive.current || mutation.current || restoreOperation.snapshot().busy || !ownerRef.current) return null
    const controller = beginRequest()
    if (!controller) return null
    mutation.current = controller
    setBusy(true); setError(''); setNotice('')
    return controller
  }
  const finishMutation = controller => {
    requests.current.delete(controller)
    if (mutation.current === controller) {
      mutation.current = null
      if (alive.current) setBusy(false)
    }
  }
  const load = useCallback(async before => {
    listRequest.current?.abort()
    const controller = beginRequest()
    if (!controller) return
    listRequest.current = controller
    setLoading(true); setListError('')
    try {
      const response = await request.get(base, { params: before == null ? {} : { beforeRevision: before }, ...restoreConfig(controller.context, controller.signal) })
      if (!isLive(controller)) return
      historyContext.current = controller.context
      setHistory(response.data)
      setVersions(old => before == null ? response.data.list : [...old, ...response.data.list])
      if (isOwner) {
        const policy = await request.get(base + '/retention', restoreConfig(controller.context, controller.signal))
        if (isLive(controller)) setRetention(policy.data)
      }
      if (isLive(controller)) setError('')
    } catch (ex) { if (isLive(controller)) setListError(ex.message || '请刷新列表重试。') }
    finally {
      requests.current.delete(controller)
      if (listRequest.current === controller) {
        listRequest.current = null
        if (alive.current) {
          setLoading(false)
          if (!isLive(controller)) setListError('当前账号暂时无法核对，请恢复账号读取后刷新历史列表。')
        }
      }
    }
  }, [base, request, restoreConfig, beginRequest, isLive, isOwner])
  useEffect(() => {
    const activeRequests = requests.current
    const invalidateSelection = () => { selectionRequest.current++ }
    alive.current = true
    historyContext.current = null; previewContext.current = null
    setHistory(null); setVersions([]); setPreviewSelection(null); setPreview(null); setPreviewLoading(false)
    setPreviewError(''); setRetention(null); setBusy(false); setLoading(false); setListError(''); setError(''); setNotice(''); setName('')
    load()
    return () => {
      alive.current = false
      invalidateSelection()
      for (const controller of activeRequests) controller.abort()
      activeRequests.clear()
      listRequest.current = null; previewRequest.current = null; mutation.current = null
    }
  }, [docId, restoreOperation.identityEpoch, load])
  const choose = async (revision) => {
    previewRequest.current?.abort()
    const controller = beginRequest()
    if (!controller) return
    previewRequest.current = controller
    const ticket = ++selectionRequest.current
    setPreviewSelection({ revision }); setPreview(null); setPreviewLoading(true); setPreviewError(''); setName('')
    try {
      const response = await request.get(`${base}/${revision}`, restoreOperation.config(controller.context, controller.signal))
      if (isLive(controller) && ticket === selectionRequest.current) {
        previewContext.current = controller.context
        setPreview(response.data.content); setError('')
        setName(history?.namedVersions.find(version => version.revision === revision)?.name || '')
      }
    } catch (ex) { if (isLive(controller) && ticket === selectionRequest.current) setPreviewError(ex.message || '版本读取失败') }
    finally {
      requests.current.delete(controller)
      if (previewRequest.current === controller) previewRequest.current = null
      if (alive.current && ticket === selectionRequest.current) setPreviewLoading(false)
    }
  }
  const mark = async (remove = false) => {
    const controller = beginMutation()
    if (!controller) return
    try {
      if (remove) await request.delete(`${base}/${selected}/name`, restoreOperation.config(controller.context, controller.signal))
      else await request.put(`${base}/${selected}/name`, { name }, restoreOperation.config(controller.context, controller.signal))
      if (isLive(controller)) { setNotice(remove ? '已取消重要版本标记' : '重要版本已保存'); await load() }
    } catch (ex) { if (isLive(controller)) setError(mutationError(ex, '重要版本更新结果未确认，请刷新列表核对后再决定是否重试')) }
    finally { finishMutation(controller) }
  }
  const restore = (targetRevision, expectedRevision, context) => {
    if (!alive.current || mutation.current || !restoreOperation.isCurrent(context)) return
    return restoreOperation.start(targetRevision, expectedRevision)
  }
  const returnToVersion = () => {
    const row = versionList.current?.querySelector(`[data-history-revision="${selected}"]`)
    const control = row && !row.disabled ? row : listRefreshControl.current
    control?.focus({ preventScroll: true })
    control?.scrollIntoView({ block: row === control ? 'center' : 'nearest', inline: 'nearest', behavior: previewScrollBehavior() })
  }
  const named = history?.namedVersions || []
  const compact = async (context) => {
    if (restoreOperation.snapshot().target || !restoreOperation.isCurrent(context)) return
    const controller = beginMutation()
    if (!controller) return
    try {
      await request.post(base + '/compact', { expectedRevision: retention.currentRevision, beforeRevision: retention.proposedMinimumRevision }, restoreOperation.config(controller.context, controller.signal))
      if (isLive(controller)) { setPreviewSelection(null); setPreview(null); setNotice('历史已清理，重要版本继续保留'); await load() }
    } catch (ex) { if (isLive(controller)) setError(mutationError(ex, '历史清理结果未确认，请刷新列表和保留范围后再决定是否重试')) }
    finally { finishMutation(controller) }
  }
  const rows = [...new Map([
    ...(history && !versions.some(v => v.revision === history.minimumRevision)
      ? [{ revision: history.minimumRevision, name: history.minimumRevision === 0 ? '初始版本' : '保留范围起点' }] : []),
    ...(history && !versions.some(v => v.revision === history.currentRevision)
      ? [{ revision: history.currentRevision, name: '当前版本' }] : []),
    ...(history ? versions : []), ...named,
  ].map(v => [v.revision, v])).values()].sort((a, b) => b.revision - a.revision)
  const restoreFeedback = (restoreError || restoreOperation.notice || restoreOperation.target) &&
    <div ref={restoreFeedbackRegion} className="history-restore-feedback" role="region" aria-label="历史恢复结果">
    {restoreOperation.error && <Alert type="warning" showIcon message={restoreOperation.error} />}
    {restoreOperation.notice && <Alert showIcon type={restoreOperation.notice.type} message={restoreOperation.notice.message} />}
    {restoreOperation.target && <Alert type="warning" showIcon
      message={`待确认的恢复：版本 ${restoreOperation.target.targetRevision}`}
      description="原请求已保存在此浏览器。关闭窗口、刷新或重新登录原账号后，仍可在本篇历史中确认；查看其他版本不会改变原目标。请先确认结果，再恢复其他版本或清理历史。"
      action={<Space wrap>
        <Button loading={restoreOperation.busy} disabled={writing || !isOwner} onClick={() => {
          if (!mutation.current) restoreOperation.retryOriginal()
        }}>确认原恢复</Button>
        <Button disabled={writing} onClick={() => {
          const confirmation = restoreOperation.prepareEndWaiting()
          if (!confirmation) return
          modal.confirm({ className: 'history-confirm-modal', title: '结束原恢复的等待？',
            content: `原请求可能已经恢复到版本 ${confirmation.target.targetRevision}。结束等待不会撤销或确认该恢复；再次恢复可能生成另一个版本。请先查看当前正文。`,
            okText: '确认结束等待', cancelText: '继续等待', onOk: () => restoreOperation.endWaiting(confirmation) })
        }}>结束等待</Button>
      </Space>} />}
    </div>
  return <Drawer rootClassName="history-drawer" title="历史版本" aria-label="历史版本" open width={720} onClose={onClose} maskClosable={!writing} closable={!writing} keyboard={!writing}>
    {contextHolder}
    <div className="history-workspace" data-loaded={Boolean(history)}>
      <section className="history-list-panel workspace-directory-navigation" aria-labelledby="history-list-title">
        <h3 id="history-list-title">版本列表</h3>
        {error && <Alert type="warning" showIcon message={error} />}
        {notice && <Alert type="success" showIcon message={notice} />}
        {listError && <Alert className="history-list-read-error" type="warning" showIcon
          message={history ? '历史资料未能完整读取' : '历史版本未能读取'} description={listError} />}
        <div className="history-list-status" role="status">
          {loading && <><Spin size="small" /> 正在读取历史版本…</>}
        </div>
        {!(history && selected != null) && restoreFeedback}
        {history && <p className="history-list-summary">当前版本：{history.currentRevision} · 从版本 {history.minimumRevision} 起保留连续历史</p>}
        {history && <div ref={versionList} className="history-version-list" aria-busy={loading}>
          <List rowKey="revision" dataSource={rows} renderItem={version => {
            const isSelected = selected === version.revision
            const important = named.some(entry => entry.revision === version.revision)
            const detailsId = `history-version-meta-${version.revision}`
            return <List.Item className="workspace-directory-row">
              <Button type="text" className="workspace-directory-switch" disabled={writing || loading}
                aria-label={`查看版本 ${version.revision}`} aria-expanded={isSelected} aria-controls={isSelected ? 'history-preview-pane' : undefined}
                aria-describedby={detailsId} data-history-revision={version.revision} onClick={() => choose(version.revision)}>
                <span className="workspace-directory-copy" id={detailsId}>
                  <span className="workspace-directory-name">{version.name || `版本 ${version.revision}`}</span>
                  {(version.savedAt || version.author) && <span className="workspace-directory-meta history-version-details">
                    {version.savedAt && <span>{version.savedAt}</span>}
                    {version.author && <span>{version.author}</span>}
                  </span>}
                  {important && <Tag className="history-version-mark">重要版本</Tag>}
                </span>
                <ArrowRightOutlined aria-hidden="true" />
              </Button>
            </List.Item>
          }} />
        </div>}
        {retention && <p className="history-retention">{retention.protectedDocument ? '该文档受保护，不清理历史' :
          `普通历史保留 ${retention.days} 天，最多 ${retention.maxOperations} 次操作、${Math.round(retention.maxBytes/1024/1024)} MiB。自动清理${retention.enabled?'已开启':'未开启'}。`} 重要版本继续保留。</p>}
        {isOwner && retention && retention.proposedMinimumRevision > retention.minimumRevision && <Button danger disabled={writing || Boolean(restoreOperation.target)} onClick={() => {
          const context = restoreOperation.captureContext()
          if (!context) return
          modal.confirm({
            className: 'history-confirm-modal', title: '清理超过保留范围的普通历史？',
            content: `版本 ${retention.proposedMinimumRevision} 之前的普通历史将不可恢复；重要版本和当前正文保留。`,
            okText: '确认清理', cancelText: '取消', onOk: () => compact(context),
          })
        }}>清理过期历史</Button>}
        <Space className="history-list-actions" wrap>
          <Button ref={listRefreshControl} className="history-list-refresh" aria-disabled={loading || writing}
            onClick={() => { if (!loading && !writing) load() }}>刷新列表</Button>
          {history?.nextBeforeRevision != null && <Button disabled={loading || writing} onClick={() => load(history.nextBeforeRevision)}>加载更早版本</Button>}
        </Space>
      </section>
      {history && selected == null && <div className="history-preview-placeholder"><p>选择版本查看正文</p></div>}
      {history && selected != null && <section ref={previewRegion} id="history-preview-pane" className="history-preview" tabIndex={-1} aria-label={`版本 ${selected} 预览`}>
        <div className="history-preview-heading" data-failed={Boolean(previewError)}>
          <h3>版本 {selected}</h3>
          {previewLoading && <div className="history-preview-state" role="status"><Spin size="small" /> 正在加载版本…</div>}
          {previewError && <Alert className="history-preview-state" type="warning" showIcon message={previewError}
            action={<Button onClick={() => choose(selected)}>重试此版本</Button>} />}
          <Button type="text" className="history-list-return" icon={<ArrowLeftOutlined aria-hidden="true" />}
            onClick={returnToVersion}>返回版本列表</Button>
        </div>
        {preview && <DocumentPreview content={preview} label="历史版本内容" />}
        {isOwner && preview && <div ref={previewActions}><Space direction="vertical" style={{ width: '100%', marginTop: 16 }}>
          <Input value={name} maxLength={100} disabled={writing} onChange={e => setName(e.target.value)} placeholder="重要版本名称" aria-label="重要版本名称" />
          <Space wrap>
            <Button disabled={writing || !name.trim()} onClick={() => mark()}>保存重要版本</Button>
            {named.some(n => n.revision === selected) && <Button disabled={writing} onClick={() => mark(true)}>取消标记</Button>}
            <Button danger loading={restoreOperation.busy} disabled={writing || restoreOperation.trackingFailed || Boolean(restoreOperation.target) || loading || !history} onClick={() => {
              const context = restoreOperation.captureContext()
              if (!context) return
              const targetRevision = selected, expectedRevision = history.currentRevision
              modal.confirm({
                className: 'history-confirm-modal', title: `恢复到版本 ${selected}？`,
                content: '将用该版本的正文生成一个新版本，保留已有历史，并同步给其他在线协作者。',
                okText: '确认恢复', cancelText: '取消', onOk: () => restore(targetRevision, expectedRevision, context),
              })
            }}>恢复此版本</Button>
          </Space>
        </Space></div>}
        {restoreFeedback}
      </section>}
    </div>
  </Drawer>
}
