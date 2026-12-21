import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { followPendingImages } from './privateImages'

const readingPositions = new Map()
const MAX_POSITIONS = 24
const READING_GAP = 10
const READING_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '])

function keepCurrentReadingPosition(cancelRestore) {
  function onWheel(event) {
    if (event.deltaY && !event.ctrlKey && !event.defaultPrevented) cancelRestore()
  }
  function onKeyDown(event) {
    if (event.defaultPrevented || event.isComposing || event.altKey || !READING_KEYS.has(event.key)) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input, textarea, select, [role="combobox"]')) return
    if (event.key === ' ' && target?.closest('button, a[href], summary')) return
    cancelRestore()
  }
  // Scroll events also fire when the browser lays out the newly loaded document.
  window.addEventListener('wheel', onWheel, { passive: true })
  window.addEventListener('touchmove', cancelRestore, { passive: true })
  window.addEventListener('keydown', onKeyDown)
  return () => {
    window.removeEventListener('wheel', onWheel)
    window.removeEventListener('touchmove', cancelRestore)
    window.removeEventListener('keydown', onKeyDown)
  }
}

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

export default function useDocumentReadingPosition({ enabled, restore, ready, docId, routeKey, returnPath,
  session, editorHostRef, visibleTextTop, getSavedRevision }) {
  const handledRoute = useRef(null)
  const identity = session.identity
  const key = enabled && identity ? JSON.stringify([identity.service, identity.account, docId]) : null

  useLayoutEffect(() => {
    if (!restore || !key || handledRoute.current === routeKey || !session.current()) return
    const position = readingPositions.get(key)
    if (!position) return
    const revision = ready ? getSavedRevision() : undefined
    if (revision === undefined) {
      return keepCurrentReadingPosition(() => {
        handledRoute.current = routeKey
        readingPositions.delete(key)
      })
    }
    handledRoute.current = routeKey
    if (position.revision !== revision) return
    const editor = editorHostRef.current?.querySelector('.ql-editor')
    const block = editor?.children[position.index]
    if (!block) return
    function offset() {
      const rect = block.getBoundingClientRect()
      return rect.top + position.fraction * rect.height - visibleTextTop() - READING_GAP
    }
    function align() {
      // Once the block is near the top, the sticky controls report their scrolled height.
      block.scrollIntoView({ block: 'start', behavior: 'instant' })
      window.scrollBy({ top: offset(), behavior: 'instant' })
    }
    align()
    return followPendingImages(editor, () => {
      if (!session.current() || getSavedRevision() !== revision || !block.isConnected ||
          editor.children[position.index] !== block) return false
      // Native scroll anchoring may already have kept the passage in place.
      if (Math.abs(offset()) > 1) align()
      return true
    })
  }, [editorHostRef, getSavedRevision, key, ready, restore, routeKey, session, visibleTextTop])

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
