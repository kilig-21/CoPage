import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Layout, Skeleton, Typography } from 'antd'
import { ArrowRightOutlined, FileTextOutlined, PlusOutlined } from '@ant-design/icons'
import { Link, useLocation } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'
import ReturnedDocumentNotice from '../components/ReturnedDocumentNotice'
import { usePageSession } from '../auth/PageSessionContext'
import { parseAccountProfile } from '../auth/accountProfile'
import { hasAccountDraftRecords } from '../editor/accountDrafts'
import WorkspaceOverview from '../components/WorkspaceOverview'
import WorkspaceHeader from '../components/WorkspaceHeader'
import DocumentLifecycleFeedback from '../components/DocumentLifecycleFeedback'
import DocumentUpdatedAt from '../components/DocumentUpdatedAt'
import DocumentListTitle from '../components/DocumentListTitle'
import PendingDocumentCreations from '../components/PendingDocumentCreations'
import useBlankDocumentCreation from '../api/useBlankDocumentCreation'
import useDocumentLifecycle from '../api/useDocumentLifecycle'
import useWorkspaceOverview from '../api/useWorkspaceOverview'
import { requestFailureMessage } from '../api/requestError'
import '../styles/workbench.css'

const loadDraftsDrawer = () => import('../components/AccountDraftsDrawer')

export default function Home() {
  const session = usePageSession()
  const { request } = session
  const location = useLocation()
  const sourcePath = location.pathname + location.search + location.hash
  const workspace = useWorkspaceOverview()
  const invitationCount = workspace.data?.pendingInvitationCount ?? 0
  const invitationName = invitationCount === 1 ? workspace.data.invitations[0]?.name : null
  const { creating, activeCreationKey, createBlankDocument, openCreatedDocument, creationIdentity } = useBlankDocumentCreation()
  const [data, setData] = useState(null)
  const recent = data?.recent ?? []
  const titleCounts = new Map()
  for (const doc of recent) titleCounts.set(doc.title, (titleCounts.get(doc.title) ?? 0) + 1)
  const [profile, setProfile] = useState(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileError, setProfileError] = useState('')
  const [profileRefresh, setProfileRefresh] = useState(0)
  const profileRetry = useRef(null)
  const greeting = useRef(null)
  const displayName = profile?.nickname?.trim() || profile?.username || session.identity?.account
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const recentSection = useRef(null)
  const recentResults = useRef(null)
  const recentStatus = loading ? '正在加载最近文档' : data
    ? data.recent.length ? `最近文档已加载，显示 ${data.recent.length} 篇` : '没有最近文档'
    : ''
  const lifecycle = useDocumentLifecycle({ onConfirmed: () => setRefresh(value => value + 1) })
  const [DraftsDrawer, setDraftsDrawer] = useState(null)
  const [draftsStatus, setDraftsStatus] = useState('idle')
  const [draftSession, setDraftSession] = useState(null)
  const hasLocalDrafts = draftSession === session
  const draftsTrigger = useRef(null)
  const draftsRetry = useRef(null)
  const main = useRef(null)
  useEffect(() => {
    if (!hasLocalDrafts) return
    function prepareDraftsDrawer() {
      if (navigator.onLine) void loadDraftsDrawer().catch(() => {})
    }
    prepareDraftsDrawer()
    window.addEventListener('online', prepareDraftsDrawer)
    return () => window.removeEventListener('online', prepareDraftsDrawer)
  }, [hasLocalDrafts])
  async function openDrafts(event) {
    if (draftsStatus === 'loading' || !session.current()) return
    draftsTrigger.current = event.currentTarget
    setDraftsStatus('loading')
    try {
      const { default: Drawer } = await loadDraftsDrawer()
      if (session.current()) setDraftsDrawer(() => Drawer)
      setDraftsStatus('idle')
    } catch {
      setDraftsStatus(session.current() ? 'failed' : 'idle')
    }
  }
  function closeDrafts() {
    setDraftsDrawer(null)
    queueMicrotask(() => {
      const trigger = draftsTrigger.current
      const target = trigger?.isConnected ? trigger : main.current
      target?.focus({ preventScroll: true })
    })
  }
  useEffect(() => {
    if (draftsStatus === 'failed' && document.activeElement === draftsTrigger.current) {
      draftsRetry.current?.focus()
    }
  }, [draftsStatus])
  useEffect(() => {
    function updateDraftPresence() {
      try {
        const hasRecords = hasAccountDraftRecords({
          storage: localStorage, username: session.identity?.account, isCurrent: session.current,
        })
        setDraftSession(hasRecords ? session : null)
      } catch {
        setDraftSession(null)
      }
    }
    updateDraftPresence()
    window.addEventListener('storage', updateDraftPresence)
    window.addEventListener('copage-auth-changed', updateDraftPresence)
    return () => {
      window.removeEventListener('storage', updateDraftPresence)
      window.removeEventListener('copage-auth-changed', updateDraftPresence)
    }
  }, [session])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); setData(null)
    request.get('/doc/workbench', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return
      setData(data)
    }).catch(failure => {
      if (!controller.signal.aborted) setError(requestFailureMessage(failure, '文档概览暂时无法加载，请重试。'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [refresh, request])
  useEffect(() => {
    const controller = new AbortController()
    setProfileLoading(true)
    request.get('/account/me', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return
      setProfile(parseAccountProfile(data))
      setProfileError('')
      if (greeting.current && document.activeElement === profileRetry.current) {
        greeting.current.focus({ preventScroll: true })
        greeting.current.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
    }).catch(failure => {
      if (!controller.signal.aborted) setProfileError(requestFailureMessage(failure, '账号资料暂时无法加载，可单独重试。'))
    }).finally(() => { if (!controller.signal.aborted) setProfileLoading(false) })
    return () => controller.abort()
  }, [profileRefresh, request])
  const draftsAction = <>
    <Button loading={draftsStatus === 'loading'} aria-busy={draftsStatus === 'loading'} onClick={openDrafts}>
      {draftsStatus === 'loading' ? '正在打开草稿…' : '查看本地草稿'}
    </Button>
    {draftsStatus === 'failed' && <Alert className="cp-workbench-draft-error" type="warning" showIcon
      message="暂时无法打开草稿清单" description="请在网络可用时刷新页面，本地记录会保留。"
      action={<Button ref={draftsRetry} onClick={() => window.location.reload()}>刷新页面</Button>} />}
  </>
  function retryRecentDocuments() {
    focusWorkspaceRegion(recentResults.current, recentSection.current)
    setRefresh(value => value + 1)
  }
  return <Layout className="app-shell">
    <WorkspaceHeader title="工作台" />
    <main ref={main} id="workspace-main" tabIndex={-1} className="content-wrap workbench">
      <header className="cp-workbench-heading">
        <div className="cp-workbench-intro">
          <div className="cp-workbench-identity">
            <Typography.Title level={1}>工作台</Typography.Title>
            {displayName && <p ref={greeting} tabIndex={-1} className="cp-workbench-greeting">你好，{displayName}</p>}
          </div>
          {invitationCount > 0 && <section className="cp-workbench-invitations" aria-label="小组邀请提醒">
            <Link to="/groups#group-invitations">
              <span role="status">
                <strong>{invitationCount} 个小组邀请</strong>
                {invitationName && <span title={invitationName}>{invitationName}</span>}
              </span>
              <span className="cp-workbench-sr-only">查看并处理邀请</span>
              <ArrowRightOutlined aria-hidden="true" />
            </Link>
          </section>}
        </div>
        <div className="cp-workbench-actions">
          <Button size="large" type="primary" icon={<PlusOutlined aria-hidden="true" />}
            loading={creating} aria-busy={creating} onClick={createBlankDocument}>新建文档</Button>
          <Link to="/templates" className="cp-workbench-action">从模板开始</Link>
        </div>
      </header>
      {hasLocalDrafts && <section className="cp-workbench-notice" aria-label="本地草稿提醒">
        <p role="status"><strong>有本地草稿</strong><span>可核对此浏览器保存的记录，或下载副本。</span></p>
        {draftsAction}
      </section>}
      <PendingDocumentCreations expectedIdentity={creationIdentity} disabled={creating} activeCreationKeys={[activeCreationKey]} onCreated={openCreatedDocument} />
      <DocumentLifecycleFeedback lifecycle={lifecycle} returnTo={sourcePath} />
      <div className="cp-workbench-layout">
        <section ref={recentSection} className="workbench-documents" aria-labelledby="workbench-recent-title">
          <div className="cp-workbench-section-title">
            <Typography.Title level={2} id="workbench-recent-title">最近文档</Typography.Title>
            <Link to="/docs">全部文档<ArrowRightOutlined aria-hidden="true" /></Link>
          </div>
          <p role="status" className="cp-workbench-sr-only">{recentStatus}</p>
          <div ref={recentResults} role="group" aria-label="最近文档结果" aria-busy={loading} tabIndex={-1} className="cp-workbench-recent-results">
            {loading && <div className="cp-workbench-recent-status" aria-hidden="true">
              <Skeleton title={false} paragraph={{ rows: 2 }} />
            </div>}
            {error && <Alert type="error" showIcon message={error}
              action={<Button onClick={retryRecentDocuments}>重试文档概览</Button>} />}
            <ReturnedDocumentNotice docs={data?.recent} sourcePath={sourcePath}
              complete={data && data.ownedCount + data.sharedCount === recent.length} />
            {recent.length > 0 && <ul className="cp-recent-list">
              {recent.map((doc, index) => {
                const featured = index === 0
                const titleId = `recent-document-title-${doc.id}`
                const metaId = `recent-document-meta-${doc.id}`
                return <li key={doc.id}>
                  <Link className={featured ? 'cp-recent-link cp-recent-featured' : 'cp-recent-link'}
                    to={documentHref(doc.id, sourcePath)} state={{ resumeDocumentReading: doc.id }}
                    data-document-id={doc.id} aria-labelledby={titleId} aria-describedby={metaId}>
                    {!featured && <FileTextOutlined className="cp-recent-document-icon" aria-hidden="true" />}
                    <span className="cp-recent-document-text">
                      {featured && <span className="cp-recent-resume">{doc.isOwner || doc.permission === 2 ? '继续编辑' : '继续阅读'}</span>}
                      <strong id={titleId}><DocumentListTitle title={doc.title} /></strong>
                      <span id={metaId} className="cp-recent-document-meta">
                        <span>{doc.isOwner ? '我创建的' : doc.permission === 2 ? '可编辑' : '只读'}</span>
                        {titleCounts.get(doc.title) > 1 && <span className="cp-recent-document-id">文档 #{doc.id}</span>}
                        {!doc.isOwner && <span>{typeof doc.ownerName === 'string' && doc.ownerName.trim() ? doc.ownerName
                          : Number.isSafeInteger(doc.ownerId) && doc.ownerId > 0 ? '用户 #' + doc.ownerId : '所有者暂不可用'}</span>}
                        <DocumentUpdatedAt value={doc.updateTime} />
                      </span>
                    </span>
                    <ArrowRightOutlined className="cp-recent-arrow" aria-hidden="true" />
                  </Link>
                </li>
              })}
            </ul>}
            {data?.recent.length === 0 && <p className="cp-workbench-empty">新建一篇文档，或请同伴与你共享文档。</p>}
          </div>
        </section>
        <aside className="cp-workbench-secondary" aria-labelledby="workbench-index-title">
          <div className="cp-workbench-section-title">
            <Typography.Title level={2} id="workbench-index-title">资料索引</Typography.Title>
          </div>
          {data && <section className="cp-workbench-index-section" aria-labelledby="workbench-document-types">
            <h3 id="workbench-document-types">文档分类</h3>
            <div className="cp-workbench-index-links">
              <Link to="/docs?scope=owned"><span>我创建的文档</span><strong>{data.ownedCount}</strong></Link>
              <Link to="/docs?scope=shared"><span>与我协作的文档</span><strong>{data.sharedCount}</strong></Link>
            </div>
          </section>}
          <WorkspaceOverview {...workspace} />
          {!hasLocalDrafts && <section className="cp-workbench-index-section cp-workbench-tools" aria-label="本地草稿">
            {draftsAction}
          </section>}
          {profileError && <Alert className="cp-workbench-profile-error" type="warning" showIcon message={profileError}
            action={<Button loading={profileLoading} aria-busy={profileLoading} onClick={event => {
              profileRetry.current = event.currentTarget
              setProfileRefresh(value => value + 1)
            }}>重试账号资料</Button>} />}
        </aside>
      </div>
    </main>
    {DraftsDrawer && <DraftsDrawer sourcePath={sourcePath} onClose={closeDrafts} />}
  </Layout>
}
