import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

export default function WorkspaceRouteFocus({ previousSurface }) {
  const location = useLocation()
  const navigationType = useNavigationType()
  const surface = location.pathname === '/templates'
    ? `${location.pathname}:${new URLSearchParams(location.search).get('source') === 'personal' ? 'personal' : 'builtin'}`
    : location.pathname

  useLayoutEffect(() => {
    const previous = previousSurface.current
    previousSurface.current = surface
    // Only explicit workbench links should reset the page, including a second click on the current tab.
    const showWorkbench = surface === '/home' && location.state?.showWorkbenchHeading && navigationType !== 'POP'
    if (showWorkbench) window.scrollTo({ top: 0, behavior: 'instant' })
    if (!showWorkbench && (previous === null || previous === surface)) return
    const main = document.getElementById('workspace-main')
    const heading = main?.querySelector('h1')
    // Keep focus already placed inside the new page by its own controls.
    if (!heading || main.contains(document.activeElement)) return
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
  }, [previousSurface, surface, location.key, location.state, navigationType])

  return null
}
