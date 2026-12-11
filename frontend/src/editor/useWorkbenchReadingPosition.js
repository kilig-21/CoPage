import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

const readingPositions = new Map()
const MAX_POSITIONS = 24
const READING_GAP = 10

function firstReadableBlock(blocks, readingTop) {
  let low = 0
  let high = blocks.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (blocks[middle].getBoundingClientRect().bottom <= readingTop) low = middle + 1
    else high = middle
  }
  return low
}

export default function useWorkbenchReadingPosition({ enabled, ready, docId, routeKey, returnPath,
  session, editorHostRef, visibleTextTop, getSavedRevision }) {
  const restoredRoute = useRef(null)
  const identity = session.identity
  const key = enabled && identity ? JSON.stringify([identity.service, identity.account, docId]) : null

  useLayoutEffect(() => {
    if (!key || !ready || restoredRoute.current === routeKey || !session.current()) return
    const revision = getSavedRevision()
    if (revision === undefined) return
    restoredRoute.current = routeKey
    const position = readingPositions.get(key)
    if (!position || position.revision !== revision) return
    const block = editorHostRef.current?.querySelector('.ql-editor')?.children[position.index]
    if (!block) return
    // Once the block is near the top, the sticky controls report their scrolled height.
    block.scrollIntoView({ block: 'start', behavior: 'instant' })
    const rect = block.getBoundingClientRect()
    window.scrollBy({ top: rect.top + position.fraction * rect.height - visibleTextTop() - READING_GAP,
      behavior: 'instant' })
  }, [editorHostRef, getSavedRevision, key, ready, routeKey, session, visibleTextTop])

  const rememberPosition = useCallback(() => {
    if (!key || !ready || !session.current()) return
    const revision = getSavedRevision()
    const blocks = editorHostRef.current?.querySelector('.ql-editor')?.children
    if (revision === undefined || !blocks) return
    const readingTop = visibleTextTop() + READING_GAP
    const index = firstReadableBlock(blocks, readingTop)
    const rect = blocks[index]?.getBoundingClientRect()
    readingPositions.delete(key)
    if (window.scrollY < 1 || !rect?.height || rect.top >= window.innerHeight) return
    readingPositions.set(key, { revision, index, fraction: Math.max(0, readingTop - rect.top) / rect.height })
    if (readingPositions.size > MAX_POSITIONS) readingPositions.delete(readingPositions.keys().next().value)
  }, [editorHostRef, getSavedRevision, key, ready, session, visibleTextTop])

  useEffect(() => {
    if (!key) return undefined
    function rememberOnBrowserReturn() {
      const { pathname, search, hash } = window.location
      if (pathname + search + hash === returnPath) rememberPosition()
    }
    window.addEventListener('popstate', rememberOnBrowserReturn, true)
    return () => window.removeEventListener('popstate', rememberOnBrowserReturn, true)
  }, [key, rememberPosition, returnPath])

  return rememberPosition
}
