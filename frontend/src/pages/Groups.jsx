import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftOutlined, ArrowRightOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Input, Layout, List, Modal, Pagination, Popconfirm, Select, Space, Typography } from 'antd'
import ListEmptyState from '../components/ListEmptyState'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import request from '../api/request'
import { usePageSession } from '../auth/PageSessionContext'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import WorkspaceSegments from '../components/WorkspaceSegments'
import CreateGroupModal from '../components/CreateGroupModal'
import PendingGroupCreations from '../components/PendingGroupCreations'
import WorkspaceDetailCard from '../components/WorkspaceDetailCard'
import { createGroupWaiting } from '../api/groupWaiting'
import { createGroupSession, isGroupSessionFailure } from '../api/groupSession'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'

const roles = { owner: '创建者', admin: '管理员', member: '成员' }
const options = [{ value: 'member', label: '成员' }, { value: 'admin', label: '管理员' }]
const SIZE = 20
const validId = raw => Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : 0
const readIdentity = () => ({ account: localStorage.getItem('collab-user'), token: localStorage.getItem('collab-token'), service: request.defaults.baseURL })

function GroupFields({ fields, busy, blocked, uncertain, error, onClose, onReview, onSave, onRelogin }) {
  const [name, setName] = useState(fields.name || '')
  const [description, setDescription] = useState(fields.description || '')
  return <Modal className="group-fields-modal" open title="修改小组资料" closable={!busy}
    maskClosable={!busy} keyboard={!busy} onCancel={onClose} footer={[
      <Button key="cancel" disabled={busy} onClick={onClose}>取消</Button>,
      uncertain && <Button key="review" disabled={busy} onClick={onReview}>核对当前列表</Button>,
      <Button key="save" type="primary" loading={busy} disabled={blocked || uncertain || !name.trim()}
        onClick={() => onSave({ name: name.trim(), description: description.trim() })}>保存资料</Button>,
    ]}>
    <Typography.Paragraph>小组负责组织成员与资料分类；文档仍需所有者逐篇授权。</Typography.Paragraph>
    {error && <Alert type="error" showIcon message={error} action={blocked && <Button onClick={onRelogin}>重新登录</Button>} />}
    <Typography.Paragraph>小组名称</Typography.Paragraph>
    <Input aria-label="小组名称" maxLength={80} autoFocus disabled={busy || blocked} value={name} onChange={e => setName(e.target.value)} />
    <Typography.Paragraph style={{ marginTop: 12 }}>小组简介</Typography.Paragraph>
    <Input.TextArea aria-label="小组简介" maxLength={300} showCount rows={3} disabled={busy || blocked}
      value={description} onChange={e => setDescription(e.target.value)} />
  </Modal>
}

export default function Groups() {
  const pageSession = usePageSession()
  const request = pageSession.request
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const inboxHeading = useRef(null)
  const inboxRefreshControl = useRef(null)
  const groupListHeading = useRef(null)
  useEffect(() => {
    if (location.hash !== '#group-invitations') return undefined
    const frame = requestAnimationFrame(() => focusWorkspaceRegion(inboxHeading.current))
    return () => cancelAnimationFrame(frame)
  }, [location.hash])
  const [session] = useState(() => {
    try { return { value: createGroupSession({ readIdentity: () => pageSession.current() ? readIdentity() : null }) } }
    catch (error) { return { error } }
  })
  const blockedSession = useRef(session.error || null)
  const [sessionError, setSessionError] = useState(session.error?.message || '')
  const sessionFeedback = useRef(null), feedbackAction = useRef(null)
  const keyword = (params.get('keyword') || '').slice(0, 200).trim()
  const [input, setInput] = useState(keyword)
  const archived = params.get('archived') === 'true'
  const page = Math.min(validId(params.get('page')) || 1, 1000000)
  const selected = validId(params.get('group'))
  const currentRoute = useRef({ selected, setParams })
  currentRoute.current = { selected, setParams }
  const [detailArrival, setDetailArrival] = useState(0)
  const [inboxPage, setInboxPage] = useState(1)
  const [groupResult, setGroupResult] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [inboxFrom, setInboxFrom] = useState(null)
  const [detail, setDetail] = useState(null)
  const [inboxLoading, setInboxLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTarget, setDetailTarget] = useState(0)
  const [invitationDecision, setInvitationDecision] = useState(null)
  const [invitationResult, setInvitationResult] = useState(null)
  const [error, setError] = useState('')
  const [errorResource, setErrorResource] = useState('')
  const [inboxError, setInboxError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeType, setNoticeType] = useState('success')
  const [refresh, setRefresh] = useState(0)
  const [groupRefresh, setGroupRefresh] = useState(0)
  const [inboxRefresh, setInboxRefresh] = useState(0)
  const [detailRefresh, setDetailRefresh] = useState(0)
  const groupKey = JSON.stringify([page, archived, keyword, refresh, groupRefresh])
  const currentGroups = groupResult?.key === groupKey ? groupResult : null
  const groups = currentGroups?.data
  const groupError = currentGroups?.error
  const loading = !currentGroups && !sessionError
  // 浏览器已切换地址而 React 仍显示上一帧时，旧行不能写回原筛选。
  const directoryIsCurrent = () => window.location.pathname === location.pathname && window.location.search === location.search
  const inboxKey = JSON.stringify([inboxPage, refresh, inboxRefresh])
  const currentInboxKey = useRef(inboxKey)
  currentInboxKey.current = inboxKey
  const [fields, setFields] = useState(null)
  const [creating, setCreating] = useState(false)
  const [creationBusy, setCreationBusy] = useState(false)
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const mutation = useRef(null)
  const mutationEpoch = useRef(0)
  const unconfirmed = useRef(null)
  const alive = useRef(true), creationLock = useRef(false), waitingConfirmation = useRef(null)
  const [waitingState, setWaitingState] = useState({ checking: false, reviewFailed: false })
  const [endedWaiting, setEndedWaiting] = useState(null)
  const waiting = useRef(null)
  if (!waiting.current) waiting.current = createGroupWaiting({
    readIdentity,
    getEpoch: () => mutationEpoch.current,
    isBlocked: () => Boolean(mutation.current || creationLock.current),
    onChange: state => { if (alive.current) setWaitingState(state) },
  })
  const updateCreationBusy = useCallback(value => { creationLock.current = value; setCreationBusy(value) }, [])
  const assertSession = useCallback(signal => {
    try {
      if (signal?.aborted) throw new DOMException('小组页面请求已取消', 'AbortError')
      if (blockedSession.current) throw blockedSession.current
      session.value.assertCurrent(signal)
    } catch (failure) {
      if (isGroupSessionFailure(failure)) {
        blockedSession.current = failure
        setSessionError(failure.message); setNotice('')
      }
      throw failure
    }
  }, [session])
  const runSession = useCallback((signal, send) => Promise.resolve().then(() => {
    assertSession(signal)
    return session.value.run(signal, send)
  }).catch(failure => {
    if (isGroupSessionFailure(failure)) {
      blockedSession.current = failure
      setSessionError(failure.message); setNotice('')
    }
    throw failure
  }), [assertSession, session])
  const relogin = () => navigate('/login', { replace: true, state: { from: location.pathname + location.search } })
  useLayoutEffect(() => {
    if (!sessionError || creating || fields || !sessionFeedback.current || !feedbackAction.current?.isConnected) return
    const bounds = feedbackAction.current.getBoundingClientRect()
    const headerBottom = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom || 0
    // 操作仍在眼前时才显示就近反馈；在途时已经滚离，不拉回也不抢焦点。
    if (bounds.bottom > Math.max(0, headerBottom) && bounds.top < window.innerHeight) {
      sessionFeedback.current.style.scrollMarginTop = `${Math.max(0, headerBottom) + 12}px`
      sessionFeedback.current.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }, [sessionError, creating, fields])
  useEffect(() => { alive.current = true; return () => { alive.current = false; waiting.current.cancelReview(unconfirmed.current) } }, [])
  useEffect(() => {
    mutation.current?.abort(); mutation.current = null; setBusy(false); setFields(null); setCreating(false); updateCreationBusy(false)
    return () => mutation.current?.abort()
  }, [location.key, updateCreationBusy])
  useEffect(() => setInput(keyword), [keyword])
  const choose = (id, nextPage = page, nextArchived = archived, nextKeyword = keyword) =>
    setParams({ ...(nextArchived ? { archived: 'true' } : {}), ...(nextKeyword ? { keyword: nextKeyword } : {}),
      page: String(nextPage), ...(id ? { group: String(id) } : {}) })
  function created(data) {
    assertSession()
    setDetailArrival(n => n + 1)
    setCreating(false); setError(''); setNoticeType('info')
    setNotice(data.archived ? `已确认原小组 #${data.id}，目前已归档，可在下方按当前名称查看。`
      : `已确认小组 #${data.id}，可在下方查看成员与资料。`)
    setRefresh(value => value + 1)
    choose(data.archived ? 0 : data.id, 1, data.archived,
      data.archived && typeof data.name === 'string' ? data.name : '')
  }
  const confirmRead = useCallback((resource, epoch, target = 0, readKeyword = '') => {
    assertSession()
    const pending = unconfirmed.current
    if (!pending || pending.resource !== resource || pending.epoch !== epoch || epoch !== mutationEpoch.current ||
        (resource === 'detail' && pending.target !== target) ||
        (resource === 'groups' && pending.keyword && pending.keyword !== readKeyword)) return
    if (!waiting.current.clear(pending)) return
    unconfirmed.current = null; setUncertain(false); setError('')
    const { selected, setParams } = currentRoute.current
    if (resource === 'groups' && pending.target === selected && selected && !pending.keyword) {
      setDetail(null)
      setParams(current => { const next = new URLSearchParams(current); next.delete('group'); return next }, { replace: true })
    }
    setNoticeType('info'); setNotice('已重新读取相关资料，请核对上次操作的实际结果。')
  }, [assertSession])
  function reviewOperation() {
    feedbackAction.current = document.activeElement
    try { assertSession() } catch { return }
    const pending = unconfirmed.current
    if (!pending || busy || !waiting.current.requestReview(pending)) return
    setFields(null)
    try {
      if (pending.resource === 'inbox') retryInbox()
      else if (pending.resource === 'detail') { choose(pending.target, 1, false); setDetailRefresh(n => n + 1) }
      else { choose(0, 1, pending.keyword ? false : archived, pending.keyword || keyword); setGroupRefresh(n => n + 1) }
    } catch {
      waiting.current.cancelReview(pending)
      setError('暂时无法发起核对，原操作结果仍未确认；请稍后重试。')
    }
  }
  function endWaiting(original) {
    try { assertSession() } catch { return }
    if (!original || unconfirmed.current !== original || !waiting.current.endWaiting(original)) return
    unconfirmed.current = null; setUncertain(false); setError(''); setFields(null)
    setEndedWaiting(original)
  }
  useEffect(() => {
    const controller = new AbortController()
    const epoch = mutationEpoch.current
    const read = waiting.current.startRead({ resource: 'groups', epoch, keyword })
    setGroupResult(null)
    runSession(controller.signal, config => request.get('/groups', { ...config, params: { page, size: SIZE, archived, keyword } })).then(({ data }) => {
      if (controller.signal.aborted) return
      assertSession(controller.signal)
      const last = Math.max(1, Math.ceil(data.total / SIZE))
      if (page > last) {
        currentRoute.current.setParams(current => {
          const next = new URLSearchParams(current)
          next.set('page', String(last))
          return next
        }, { replace: true })
        return
      }
      setGroupResult({ key: groupKey, data }); confirmRead('groups', epoch, 0, keyword)
    }).catch(failure => {
      if (!controller.signal.aborted && !isGroupSessionFailure(failure)) {
        waiting.current.finishRead(read, true)
        setGroupResult({ key: groupKey, error: [400, 403, 404].includes(failure?.code) ? failure.message : '小组列表未能加载，请重试。' })
      }
    }).finally(() => waiting.current.finishRead(read))
    return () => { controller.abort(); waiting.current.cancelRead(read) }
  }, [page, archived, keyword, groupKey, request, runSession, assertSession, confirmRead])
  useEffect(() => {
    const controller = new AbortController()
    const epoch = mutationEpoch.current
    const current = () => !controller.signal.aborted && currentInboxKey.current === inboxKey
    const read = waiting.current.startRead({ resource: 'inbox', epoch })
    setInboxLoading(true); setInbox(null); setInboxFrom(null); setInboxError('')
    runSession(controller.signal, config => request.get('/groups/invitations', { ...config, params: { page: inboxPage, size: SIZE } }))
      .then(({ data }) => {
        if (!current()) return
        assertSession(controller.signal)
        if (!Number.isSafeInteger(data?.total) || data.total < 0 || !Array.isArray(data.list)) throw new Error('邀请响应无效')
        const last = Math.max(1, Math.ceil(data.total / SIZE))
        if (inboxPage > last) { setInboxPage(last); return }
        setInbox(data); setInboxFrom(inboxKey); confirmRead('inbox', epoch)
      }).catch(failure => {
        if (current() && !isGroupSessionFailure(failure)) {
          waiting.current.finishRead(read, true)
          setInboxFrom(inboxKey)
          setInboxError([400, 403, 404].includes(failure?.code) ? failure.message || '收到的邀请未能加载，请重试。' : '收到的邀请未能加载，请重试。')
        }
      }).finally(() => { waiting.current.finishRead(read); if (current()) setInboxLoading(false) })
    return () => { controller.abort(); waiting.current.cancelRead(read) }
  }, [inboxPage, inboxKey, request, runSession, assertSession, confirmRead])
  useEffect(() => {
    const controller = new AbortController()
    const epoch = mutationEpoch.current
    const read = selected && !archived ? waiting.current.startRead({ resource: 'detail', epoch, target: selected }) : null
    setDetail(null); setDetailTarget(0); setDetailError(''); setUsername('')
    setDetailLoading(Boolean(selected && !archived))
    if (selected && !archived) runSession(controller.signal, config => request.get('/groups/' + selected, config))
      .then(({ data }) => { if (!controller.signal.aborted) { assertSession(controller.signal); setDetail(data); confirmRead('detail', epoch, selected) } })
      .catch(failure => {
        if (!controller.signal.aborted && !isGroupSessionFailure(failure)) {
          waiting.current.finishRead(read, true)
          setDetailError([400, 403, 404].includes(failure?.code) ? failure.message : '小组资料未能加载，请刷新重试。')
        }
      })
      .finally(() => { waiting.current.finishRead(read); if (!controller.signal.aborted) { setDetailLoading(false); setDetailTarget(selected) } })
    return () => { controller.abort(); waiting.current.cancelRead(read) }
  }, [selected, archived, refresh, detailRefresh, request, runSession, assertSession, confirmRead])
  useEffect(() => {
    const pending = unconfirmed.current
    // 用户已离开原核对目标时，只取消尚未开始的意图；无关读取本身不能记作核对失败。
    if (pending && ((pending.resource === 'detail' && (selected !== pending.target || archived)) ||
        (pending.resource === 'groups' && pending.keyword && pending.keyword !== keyword))) waiting.current.cancelReview(pending)
  }, [location.key, selected, archived, keyword])
  const groupsAvailable = Boolean(groups && !loading)
  const groupsReady = groupsAvailable && !busy && !uncertain && !creationBusy && !sessionError
  const currentInbox = inboxFrom === inboxKey ? inbox : null
  const currentInboxError = inboxFrom === inboxKey ? inboxError : ''
  const inboxReading = !sessionError && (inboxLoading || inboxFrom !== inboxKey)
  const inboxReady = Boolean(currentInbox && !inboxReading && !currentInboxError && !busy && !uncertain && !creationBusy && !sessionError)
  const emptyInbox = Boolean(currentInbox && !inboxReading && !currentInboxError && currentInbox.total === 0 &&
    Array.isArray(currentInbox.list) && currentInbox.list.length === 0)
  const inboxActionError = Boolean(error && errorResource === 'inbox')
  const joinedGroup = invitationResult?.group
  const compactInbox = emptyInbox && !inboxActionError && !joinedGroup
  const detailReady = Boolean(detail?.id === selected && !detailLoading && !busy && !uncertain && !creationBusy && !sessionError)
  const manager = detail && detail.id === selected && ['owner', 'admin'].includes(detail.role)
  useEffect(() => { if (fields?.id && !manager) setFields(null) }, [manager, fields?.id])

  function retryInbox() {
    inboxRefreshControl.current?.focus()
    setInboxRefresh(value => value + 1)
  }

  function openJoinedGroup(id) {
    inboxHeading.current?.focus({ preventScroll: true })
    setDetailArrival(n => n + 1)
    choose(id, 1, false)
  }

  async function decideInvitation(invitation, event, accept) {
    if (!inboxReady || mutation.current) return
    const trigger = event.currentTarget
    trigger.focus({ preventScroll: true })
    const decision = { groupId: invitation.groupId, accept }
    const operation = accept ? '接受邀请' : '拒绝邀请'
    const returnToInbox = () => {
      if (document.activeElement === trigger) focusWorkspaceRegion(inboxHeading.current)
    }
    setInvitationDecision(decision)
    try {
      await mutate(config => request.post('/groups/' + invitation.groupId + '/invitation',
        { accept, invitationVersion: invitation.invitationVersion }, config),
        null, () => {
          const shouldOpen = accept && document.activeElement === trigger
          setInvitationResult({
            message: accept ? '已加入小组' : '已拒绝邀请',
            group: accept && !shouldOpen ? { id: invitation.groupId, name: invitation.name } : null,
          })
          if (shouldOpen) openJoinedGroup(invitation.groupId)
          else if (!accept) returnToInbox()
        }, { resource: 'inbox', target: invitation.groupId, operation })
    } finally {
      const unresolved = unconfirmed.current
      if (unresolved?.resource === 'inbox' && unresolved.target === decision.groupId) returnToInbox()
      setInvitationDecision(current => current === decision ? null : current)
    }
  }

  async function mutate(action, label, onSuccess, { resource = 'detail', keyword: submittedKeyword, required = resource, target = selected, operation = '修改小组资料' } = {}) {
    if (required === 'groups' && !directoryIsCurrent()) return
    if (mutation.current || !(required === 'groups' ? groupsReady : required === 'inbox' ? inboxReady : detailReady)) return
    feedbackAction.current = document.activeElement
    try { assertSession() } catch { return }
    const owner = session.value.identity
    const controller = new AbortController()
    ++mutationEpoch.current
    mutation.current = controller; setBusy(true); setError(''); setNotice(''); setNoticeType('success')
    setInvitationResult(null)
    try {
      const result = await runSession(controller.signal, action)
      if (controller.signal.aborted) return
      assertSession(controller.signal)
      if (label) setNotice(label)
      onSuccess?.(result.data); setRefresh(n => n + 1)
    } catch (failure) {
      if (!controller.signal.aborted && !isGroupSessionFailure(failure)) {
        const rejected = [400, 401, 403, 404].includes(failure?.code)
        // 只有结果未确认之后发起的新读取，才能用于核对；写入期间开始的读取也可能过旧。
        unconfirmed.current = rejected ? null : Object.freeze({ resource, epoch: ++mutationEpoch.current, target, keyword: submittedKeyword, operation })
        if (unconfirmed.current) waiting.current.remember(unconfirmed.current, owner)
        setUncertain(!rejected)
        setErrorResource(resource)
        setError(rejected ? failure.message : '操作结果未确认，请刷新核对当前列表或成员关系，再决定是否重试。')
      }
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const operationError = error && <Alert type={uncertain ? 'warning' : 'error'} showIcon message={error}
    description={uncertain && unconfirmed.current && ('原小组 #' + unconfirmed.current.target + ' · ' + unconfirmed.current.operation)}
    action={uncertain && <Space wrap>
      <Button disabled={busy || creationBusy || waitingState.checking} loading={waitingState.checking} onClick={reviewOperation}>核对操作结果</Button>
      {waitingState.reviewFailed && <Popconfirm overlayClassName="document-action-confirm group-wait-confirm"
        title="结束这次操作的等待？"
        description={'原小组 #' + unconfirmed.current?.target + ' 的“' + unconfirmed.current?.operation + '”结果仍未知。这只解除当前标签的等待，不会重试、撤销或认定成功。'}
        okText="结束等待" cancelText="继续保留" disabled={busy || creationBusy || waitingState.checking}
        onOpenChange={open => { if (open) waitingConfirmation.current = unconfirmed.current }}
        onConfirm={() => { const original = waitingConfirmation.current; waitingConfirmation.current = null; endWaiting(original) }}>
        <Button disabled={busy || creationBusy || waitingState.checking}>结束本次等待</Button>
      </Popconfirm>}
    </Space>} />

  return <Layout className="app-shell">
    <WorkspaceHeader title="我的小组" guideSection="groups" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap group-page" onFocusCapture={event => { feedbackAction.current = event.target }}>
      <WorkspacePageHeading title="我的小组" description="在小组管理成员与角色。文档权限由所有者逐篇授予。">
        <Space wrap>
          <Button disabled={busy || Boolean(sessionError)} onClick={() => setRefresh(n => n + 1)}>刷新</Button>
          <Button type={selected && !archived ? 'default' : 'primary'} disabled={!groupsReady}
            onClick={() => { feedbackAction.current = document.activeElement; try { assertSession(); setError(''); setCreating(true) } catch { /* 保留原页面和输入。 */ } }}>创建小组</Button>
        </Space>
      </WorkspacePageHeading>
      {sessionError && <div ref={sessionFeedback}><Alert className="group-session-feedback" type="error" showIcon message={sessionError}
        description="已发送的操作可能已完成，请回到原账号重新读取核对；此页不会自动重试。"
        action={<Button onClick={relogin}>重新登录</Button>} /></div>}
      {!inboxActionError && operationError}
      {endedWaiting && <Alert type="warning" showIcon message={'已结束本次等待，原小组 #' + endedWaiting.target + ' 的“' + endedWaiting.operation +
        '”结果仍未知。请自行查看原资料后，再决定是否重新操作；没有自动重试、撤销或认定成功。'} />}
      {notice && <Alert type={noticeType} showIcon message={notice} />}
      <PendingGroupCreations onCreated={created} onBusyChange={updateCreationBusy} contextKey={location.key}
        expectedIdentity={session.value?.identity} assertSession={assertSession}
        disabled={Boolean(sessionError) || busy || uncertain || creating || Boolean(fields)} />
      <Card role="region" aria-label="收到的邀请" className={'group-section group-inbox-card' + (compactInbox ? ' group-inbox-empty' : '')}
        title={<div className="group-inbox-heading"><h2 id="group-invitations" className="workspace-detail-title" ref={inboxHeading} tabIndex={-1}>收到的邀请</h2>
          {invitationResult && !joinedGroup && <span className="group-inbox-status" role="status">{invitationResult.message}</span>}
          {emptyInbox && <span className="group-inbox-status">暂无待处理邀请</span>}</div>}
        extra={<Button ref={inboxRefreshControl} disabled={busy} loading={inboxReading} aria-busy={inboxReading} aria-disabled={inboxReading || busy}
          onClick={() => { if (!inboxReading && !busy) setInboxRefresh(n => n + 1) }}>刷新邀请</Button>}>
        {inboxActionError && operationError}
        {joinedGroup && <Space wrap className="group-inbox-result">
          <Typography.Text role="status">已加入「{joinedGroup.name}」</Typography.Text>
          <Button type="link" onClick={() => {
            setInvitationResult(current => ({ ...current, group: null }))
            openJoinedGroup(joinedGroup.id)
          }}>查看成员</Button>
        </Space>}
        {!emptyInbox && <>
        {currentInboxError && <Alert type="error" showIcon message={currentInboxError}
          action={<Button disabled={inboxReading || busy} onClick={retryInbox}>重试邀请</Button>} />}
        <List rowKey="groupId" loading={{ spinning: inboxReading, tip: '正在加载…' }} dataSource={currentInbox?.list || []}
          locale={{ emptyText: !currentInbox ? '邀请暂不可用' : <ListEmptyState description="暂无待处理邀请" /> }}
          renderItem={invitation => {
            const pending = invitationDecision?.groupId === invitation.groupId
            const accepting = pending && invitationDecision.accept
            const declining = pending && !invitationDecision.accept
            return <List.Item actions={[
              <Button key="accept" type="primary" disabled={!inboxReady && !accepting} aria-disabled={!inboxReady || undefined}
                aria-busy={accepting || undefined} onClick={event => decideInvitation(invitation, event, true)}>接受邀请</Button>,
              <Button key="decline" disabled={!inboxReady && !declining} aria-disabled={!inboxReady || undefined} aria-busy={declining || undefined}
                onClick={event => decideInvitation(invitation, event, false)}>拒绝</Button>,
            ]}><List.Item.Meta title={invitation.name} description={<>
              {invitation.inviterNickname}（{invitation.inviterUsername}）邀请你加入 · {invitation.createdAt}
              {pending && <div role="status">{accepting ? '正在接受邀请…' : '正在拒绝邀请…'}</div>}
            </>} /></List.Item>
          }} />
        {currentInbox?.total > SIZE && <Pagination current={inboxPage} total={currentInbox.total} pageSize={SIZE}
          showSizeChanger={false} disabled={inboxReading || busy} onChange={setInboxPage} />}
        </>}
      </Card>
      <div className="workspace-directory-layout" data-split={!archived && (selected > 0 || Boolean(groups?.list?.length))}>
        <Card role="region" aria-labelledby="group-list-title" className="workspace-directory-navigation"
          title={<h2 id="group-list-title" className="workspace-detail-title" ref={groupListHeading} tabIndex={-1}>{archived ? '已归档小组' : '我加入的小组'}</h2>}
          extra={<Button disabled={loading || busy} onClick={() => setGroupRefresh(n => n + 1)}>刷新小组</Button>}>
          <div className="workspace-directory-filters">
            <WorkspaceSegments label="小组状态" value={archived} disabled={busy}
              options={[{ label: '进行中', value: false }, { label: '已归档', value: true }]}
              onChange={value => choose(0, 1, value)} />
            <Input.Search className="cp-secondary-search" aria-label="筛选小组名称或简介" maxLength={200} value={input} disabled={busy}
              placeholder="小组名称或简介" enterButton="筛选"
              onChange={e => setInput(e.target.value)} onSearch={value => choose(0, 1, archived, value.trim())} />
            <div className="group-filter-summary">
              {groups && <Typography.Text role="status">{keyword ? '匹配的小组：' : '小组合计：'}{groups.total}</Typography.Text>}
              {keyword && <Button type="text" disabled={busy} onClick={() => choose(0, 1, archived, '')}>清除小组筛选</Button>}
            </div>
          </div>
          {groupError && <Alert type="error" showIcon message={groupError}
            action={<Button disabled={loading || busy} onClick={() => setGroupRefresh(n => n + 1)}>重试小组列表</Button>} />}
          <List rowKey="id" loading={{ spinning: loading, tip: '正在加载…' }} dataSource={groups?.list || []}
            locale={{ emptyText: !groups ? '小组暂不可用' : <ListEmptyState description={keyword ? '没有匹配的小组，请调整关键词或清除筛选' : archived ? '暂无归档小组' : '创建小组，或接受同伴的邀请'} /> }}
            renderItem={group => {
              const metadataId = `group-meta-${group.id}`
              const metadata = <span className="workspace-directory-meta" id={metadataId}>
                {roles[group.role]} · 小组 #{group.id} · {group.memberCount} 位成员
              </span>
              if (archived) return <List.Item actions={group.role === 'owner' ? [
                <Popconfirm overlayClassName="document-action-confirm" key="restore" title={'恢复“' + group.name + '”？'} description="原成员将重新获得小组访问权限；文档仍逐篇授权。"
                  disabled={!groupsReady} onConfirm={() => mutate(config => request.post('/groups/' + group.id + '/restore', {}, config), '小组已恢复', undefined, { resource: 'groups', target: group.id, operation: '恢复小组' })}>
                  <Button disabled={!groupsReady} aria-describedby={metadataId}>恢复小组</Button></Popconfirm>,
              ] : undefined}>
                <List.Item.Meta title={group.name} description={<>{metadata}{group.description && <div>{group.description}</div>}</>} />
              </List.Item>
              const isSelected = selected === group.id
              return <List.Item className="workspace-directory-row">
                <Button type="text" className="workspace-directory-switch" disabled={!groupsAvailable || busy} aria-label={`查看成员「${group.name}」`}
                  aria-describedby={metadataId} aria-expanded={isSelected} aria-controls={isSelected ? 'group-detail' : undefined}
                  onClick={() => {
                    if (!directoryIsCurrent()) return
                    setDetailArrival(n => n + 1)
                    choose(group.id)
                  }}>
                  <span className="workspace-directory-copy"><span className="workspace-directory-name">{group.name}</span>
                    {metadata}{group.description && <span className="workspace-directory-description">{group.description}</span>}</span>
                  <ArrowRightOutlined aria-hidden="true" />
                </Button>
              </List.Item>
            }} />
          {groups?.total > SIZE && <Pagination current={page} total={groups.total} pageSize={SIZE}
            showSizeChanger={false} disabled={loading || busy} onChange={next => { if (directoryIsCurrent()) choose(selected, next) }} />}
        </Card>
        {!archived && !selected && groups?.list?.length > 0 && <Card className="workspace-directory-hint">
          <ListEmptyState description="选择一个小组查看成员" />
        </Card>}
        {selected > 0 && !archived && <WorkspaceDetailCard key={selected} id="group-detail" arrival={detailArrival}
          waiting={detailLoading || detailTarget !== selected} preserveVisibleHeading
          title={detail?.id === selected ? detail.name : '小组资料'} loading={detailLoading}>
          {detailError && <Alert type="error" showIcon message={detailError}
            action={<Button disabled={detailLoading || busy} onClick={() => setDetailRefresh(n => n + 1)}>重试小组资料</Button>} />}
          <Button className="workspace-directory-return" type="text" icon={<ArrowLeftOutlined aria-hidden="true" />}
            onClick={() => focusWorkspaceRegion(groupListHeading.current)}>返回小组列表</Button>
          {detail?.id === selected && <>
            {detail.description && <Typography.Paragraph>{detail.description}</Typography.Paragraph>}
            <Space wrap className="group-detail-summary">
              <Typography.Text type="secondary">我的角色：{roles[detail.role]}</Typography.Text>
              <Link to={'/projects?scope=group&groupId=' + detail.id}
                state={{ groupDirectory: { groupId: detail.id, keyword, page } }}>查看小组项目</Link>
            </Space>
            <section aria-labelledby="group-members-title" className="group-detail-section group-members">
              <h4 id="group-members-title">成员名单</h4>
              <List rowKey="userId" dataSource={detail.members} renderItem={member => <List.Item actions={[
                detail.role === 'owner' && member.userId !== detail.ownerId && <Select key="role" aria-label={member.username + ' 的小组角色'}
                  options={options} value={member.role} disabled={!detailReady} onChange={role => mutate(config =>
                    request.put('/groups/' + detail.id + '/members/' + member.userId, { role }, config), '成员角色已更新', undefined, { operation: '更新成员角色' })} />,
                manager && member.userId !== detail.currentUserId && member.userId !== detail.ownerId &&
                  (detail.role === 'owner' || member.role === 'member') && <Popconfirm overlayClassName="document-action-confirm" key="remove" title={'移除 ' + member.username + '？'}
                    description="停止小组访问；文档单独授权保留。" disabled={!detailReady} onConfirm={() => mutate(config =>
                      request.delete('/groups/' + detail.id + '/members/' + member.userId, config), '成员已移出小组', undefined, { operation: '移除成员' })}>
                    <Button disabled={!detailReady} danger>移除成员</Button></Popconfirm>,
              ].filter(Boolean)}><List.Item.Meta title={member.nickname || member.username}
                description={member.username} /><Typography.Text type="secondary" className="group-member-role">{roles[member.role]}</Typography.Text></List.Item>} />
            </section>
            {manager && <section aria-labelledby="group-invite-title" className="group-detail-section">
              <h4 id="group-invite-title">邀请成员</h4>
              <Typography.Paragraph type="secondary">对方接受后成为成员。成员与待接受邀请合计最多 200 人。</Typography.Paragraph>
              <div className="group-invite-controls"><Input aria-label="邀请用户名" placeholder="同伴的注册用户名" value={username} maxLength={50} disabled={!detailReady}
                onChange={e => setUsername(e.target.value)} autoComplete="off" />
                <Button type="primary" disabled={!detailReady || !username.trim()} onClick={() => mutate(config =>
                  request.post('/groups/' + detail.id + '/invitations', { username: username.trim() }, config), '邀请已发送',
                  () => setUsername(''), { operation: '发送邀请' })}>发送邀请</Button></div>
              <h5>待接受邀请</h5>
              {detail.invitations?.length > 0 ? <List rowKey="userId" dataSource={detail.invitations}
                renderItem={invitation => <List.Item actions={[<Button key="cancel" disabled={!detailReady} onClick={() => mutate(config =>
                  request.delete('/groups/' + detail.id + '/invitations/' + invitation.userId, { ...config, params: { invitationVersion: invitation.invitationVersion } }), '邀请已取消', undefined, { operation: '取消邀请' })}>取消邀请</Button>]}>
                  <List.Item.Meta title={invitation.nickname || invitation.username} description={invitation.username + ' · ' + invitation.createdAt} />
                </List.Item>} /> : <p className="group-empty-invitations">没有待接受邀请</p>}
            </section>}
            <section aria-labelledby="group-management-title" className="group-detail-section">
              <h4 id="group-management-title">小组管理</h4>
              <Space wrap>
                {manager && <Button disabled={!detailReady} onClick={() => { setError(''); setFields(detail) }}>修改小组资料</Button>}
                {detail.role === 'owner' ? <Popconfirm overlayClassName="document-action-confirm" title={'归档“' + detail.name + '”？'}
                  description="取消未接受邀请，保留成员关系；原文档与单独授权继续保留。" disabled={!detailReady}
                  onConfirm={() => mutate(config => request.post('/groups/' + detail.id + '/archive', {}, config), '小组已归档，可在已归档列表恢复', () => choose(0), { resource: 'groups', required: 'detail', operation: '归档小组' })}>
                  <Button disabled={!detailReady} danger>归档小组</Button></Popconfirm> :
                  <Popconfirm overlayClassName="document-action-confirm" title={'退出“' + detail.name + '”？'} description="将停止小组访问；原有文档授权仍由文档所有者管理。"
                    disabled={!detailReady} onConfirm={() => mutate(config => request.post('/groups/' + detail.id + '/leave', {}, config), '已退出小组', () => choose(0), { resource: 'groups', required: 'detail', operation: '退出小组' })}>
                    <Button disabled={!detailReady} danger>退出小组</Button></Popconfirm>}
              </Space>
            </section>
          </>}
        </WorkspaceDetailCard>}
      </div>
    </main>
    {creating && <CreateGroupModal onClose={() => setCreating(false)} onCreated={created} onBusyChange={updateCreationBusy}
      expectedIdentity={session.value?.identity} assertSession={assertSession} />}
    {fields && <GroupFields key={fields.id} fields={fields} busy={busy} blocked={Boolean(sessionError)} uncertain={uncertain} error={sessionError || error}
      onClose={() => { if (!busy) setFields(null) }} onReview={reviewOperation}
      onRelogin={relogin}
      onSave={values => mutate(config => request.put('/groups/' + fields.id, values, config),
        '小组资料已保存', () => setFields(null))} />}
  </Layout>
}
