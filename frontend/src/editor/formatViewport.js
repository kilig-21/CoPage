const EDGE_GAP = 8

function writingBounds(range) {
  const bounds = range.getBoundingClientRect()
  if (bounds.height || !range.collapsed) return bounds
  const node = range.startContainer
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
  return element?.closest('p, h1, h2, li, blockquote, .ql-code-block')?.getBoundingClientRect() ?? bounds
}

export function captureVisibleWritingRange(editor, controls) {
  if (!editor || !controls) return null
  const selection = editor.ownerDocument.getSelection()
  if (!selection?.rangeCount) return null
  const range = selection.getRangeAt(0)
  if (!editor.contains(range.commonAncestorContainer)) return null

  const bounds = writingBounds(range)
  const view = editor.ownerDocument.defaultView
  if (!bounds.height || bounds.bottom <= controls.getBoundingClientRect().bottom || bounds.top >= view.innerHeight) return null
  return { editor, range: range.cloneRange() }
}

export function revealWritingRangeAfterExpansion(target, controls) {
  if (!target?.editor.isConnected || !controls?.isConnected) return
  const { editor, range } = target
  if (!editor.contains(range.commonAncestorContainer)) return

  const view = editor.ownerDocument.defaultView
  const top = controls.getBoundingClientRect().bottom
  const bottom = view.innerHeight
  const bounds = writingBounds(range)
  if (!bounds.height || bottom - top <= 2 * EDGE_GAP || (bounds.top >= top && bounds.bottom <= bottom)) return

  const alignTop = bounds.top - top - EDGE_GAP
  const alignBottom = bounds.bottom - bottom + EDGE_GAP
  // For a selection taller than the available area, keep as much text visible as possible.
  const minOffset = Math.min(alignTop, alignBottom)
  const maxOffset = Math.max(alignTop, alignBottom)
  const offset = Math.min(Math.max(0, minOffset), maxOffset)
  if (offset) view.scrollBy({ top: offset, behavior: 'instant' })
}
