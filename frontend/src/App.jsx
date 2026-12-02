import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { safeReturnPath, subscribeSessionChanges } from './auth/session'
import LocalDraftBackup from './components/LocalDraftBackup'
import StorageUnavailable from './components/StorageUnavailable'
import { canReadBrowserStorage } from './auth/browserStorage'
import { PageSessionProvider } from './auth/PageSessionContext'
import WorkspaceRouteFocus from './components/WorkspaceRouteFocus'
import { documentHistoryReturn } from './navigation/documents'
import { DocumentHistoryReturnContext } from './navigation/useDocumentReturnFocus'
import { reportFrontendError } from './observability/frontendErrors'

const Projects = lazy(() => import('./pages/Projects'))
const Groups = lazy(() => import('./pages/Groups'))
const Home = lazy(() => import('./pages/Home'))
const Account = lazy(() => import('./pages/Account'))
const Login = lazy(() => import('./pages/Login'))
const DocList = lazy(() => import('./pages/DocList'))
const Editor = lazy(() => import('./pages/Editor'))
const Search = lazy(() => import('./pages/Search'))
const Templates = lazy(() => import('./pages/TemplateCenter'))
const Trash = lazy(() => import('./pages/Trash'))

const PAGE_TITLES = {
  '/projects': '我的项目', '/groups': '我的小组', '/home': '工作台', '/account': '账号设置', '/login': '登录或注册', '/docs': '我的文档', '/search': '搜索文档',
  '/templates': '模板中心', '/trash': '回收站',
}

class PageBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) { reportFrontendError('render', error) }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function PageLoadFailure({ onBack, previousSurface }) {
  const heading = useRef(null)
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    previousSurface.current = pathname
    heading.current?.focus({ preventScroll: true })
  }, [pathname, previousSurface])
  return <main className="page-load-message route-load-error" role="alert">
    <h1 ref={heading} tabIndex={-1}>页面暂时无法打开</h1>
    <p>请检查网络后重新加载。已保存在浏览器中的编辑草稿会保留。</p>
    <div className="page-load-actions">
      <button type="button" onClick={() => window.location.reload()}>重新加载页面</button>
      {onBack && <button type="button" className="page-load-back" onClick={onBack}>返回上一页</button>}
    </div>
  </main>
}

function RequireAuth({ children }) {
  const location = useLocation()
  return localStorage.getItem('collab-token')
    ? children
    : <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />
}

function SessionApp() {
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  // Keep the previous entry available while the destination loads its results.
  const [routeEntry, setRouteEntry] = useState(() => ({ current: location, previous: null }))
  if (routeEntry.current !== location) setRouteEntry({ current: location, previous: routeEntry.current })
  const historyReturn = navigationType === 'POP' ? documentHistoryReturn(routeEntry.previous, location) : null
  const [sessionEpoch, setSessionEpoch] = useState(0)
  const [localBackup, setLocalBackup] = useState(null)
  const previousWorkspaceSurface = useRef(null)
  const canReturnFromFailure = navigationType === 'PUSH' && routeEntry.previous && routeEntry.previous.pathname !== location.pathname
  useEffect(() => {
    const preserve = event => setLocalBackup(current => current || event.detail)
    window.addEventListener('copage-draft-backup', preserve)
    return () => window.removeEventListener('copage-draft-backup', preserve)
  }, [])
  useEffect(() => {
    document.title = localBackup ? '未确认内容备份 · CoPage'
      : `${PAGE_TITLES[location.pathname] || '文档'} · CoPage`
  }, [location.pathname, localBackup])
  useEffect(() => {
    const expired = event => {
      window.dispatchEvent(new Event('copage-auth-changed'))
      navigate('/login', { replace: true, state: {
        expired: true, expiredCleanupFailed: Boolean(event.detail?.cleanupFailed),
        from: safeReturnPath(location.pathname === '/login'
          ? location.state?.from : location.pathname + location.search + location.hash),
      } })
    }
    window.addEventListener('copage-auth-expired', expired)
    return () => window.removeEventListener('copage-auth-expired', expired)
  }, [location, navigate])
  useEffect(() => subscribeSessionChanges(localStorage, window, () => {
    // 先同步暂停旧编辑器，再切换路由，防止组合输入在卸载时用旧身份提交。
    window.dispatchEvent(new Event('copage-auth-changed'))
    if (location.pathname === '/login') setSessionEpoch(value => value + 1)
    navigate('/login', { replace: true, state: {
      sessionChanged: true, from: safeReturnPath(location.pathname === '/login'
        ? location.state?.from : location.pathname + location.search + location.hash),
    } })
  }), [location, navigate])
  if (localBackup) {
    const { backup, canResume } = localBackup
    const requiresLogin = location.pathname === '/login' || !canResume()
    return <LocalDraftBackup backup={backup} requiresLogin={requiresLogin} onContinue={() => {
      setLocalBackup(null)
      if (requiresLogin || !canResume()) navigate('/login', { replace: true, state: {
        backupHandled: true, from: safeReturnPath(`/docs/${backup.docId}`),
      } })
    }} />
  }
  return (
    <PageBoundary key={`${location.pathname}:${sessionEpoch}`} fallback={<PageLoadFailure previousSurface={previousWorkspaceSurface}
      onBack={canReturnFromFailure ? () => navigate(-1) : undefined} />}>
    <PageSessionProvider>
    <DocumentHistoryReturnContext.Provider value={historyReturn}>
    <Suspense fallback={<main className="page-load-message" role="status">正在加载页面，请稍候…</main>}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/projects" element={<RequireAuth><Projects /></RequireAuth>} />
      <Route path="/groups" element={<RequireAuth><Groups /></RequireAuth>} />
      <Route path="/home" element={<RequireAuth><Home /></RequireAuth>} />
      <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
      <Route path="/docs" element={<RequireAuth><DocList /></RequireAuth>} />
      <Route path="/docs/:id" element={<RequireAuth><Editor /></RequireAuth>} />
      <Route path="/search" element={<RequireAuth><Search /></RequireAuth>} />
      <Route path="/templates" element={<RequireAuth><Templates /></RequireAuth>} />
      <Route path="/trash" element={<RequireAuth><Trash /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
    <WorkspaceRouteFocus previousSurface={previousWorkspaceSurface} />
    </Suspense>
    </DocumentHistoryReturnContext.Provider>
    </PageSessionProvider>
    </PageBoundary>
  )
}

export default function App() {
  const [storageReady, setStorageReady] = useState(() => canReadBrowserStorage(window))
  useEffect(() => {
    if (!storageReady) document.title = '浏览器存储不可用 · CoPage'
  }, [storageReady])
  if (!storageReady) return <StorageUnavailable onRetry={() => {
    const ready = canReadBrowserStorage(window)
    setStorageReady(ready)
    return ready
  }} />
  return <SessionApp />
}
