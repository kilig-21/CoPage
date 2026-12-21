import { clipboardPasteError } from './clipboardImages.js'
import { followPendingImages } from './privateImages.js'

export const EMPTY_DOCUMENT_FIND = { query: '', caseSensitive: false, count: 0, current: 0, contentVersion: 0, canReplace: false, matchLost: false, notice: '' }

export function findDocumentMatches(content, query, caseSensitive = false) {
  if (!query || query.includes('\0')) return new Uint32Array()
  const literal = query.replace(/[\\^$*+?.()|[\]{}]/g, '\\$&')
  const pattern = new RegExp(literal, caseSensitive ? 'gu' : 'giu')
  let result = new Uint32Array(), used = 0
  let text = '', position = 0, start = 0
  const flush = () => {
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (used === result.length) {
        const expanded = new Uint32Array(Math.max(64, result.length * 2))
        expanded.set(result)
        result = expanded
      }
      result[used++] = start + match.index
      result[used++] = match[0].length
    }
    text = ''
  }
  for (const op of content.ops) {
    if (typeof op.insert === 'string') {
      if (!text) start = position
      text += op.insert
      position += op.insert.length
    } else {
      flush()
      position++
    }
  }
  // 正文末尾换行属于文档结构，查找/替换不选中它。
  if (text.endsWith('\n')) text = text.slice(0, -1)
  flush()
  return used === result.length ? result : result.slice(0, used)
}

export function documentReplacement(content, matches, replacement, Delta) {
  if (replacement.includes('\0')) throw new Error('替换文字包含不支持的空字符')
  const source = content.ops.map(op => typeof op.insert === 'string' ? op.insert : '\ufffc').join('')
  const images = []
  let offset = 0
  for (const op of content.ops) {
    if (typeof op.insert !== 'string') images.push(offset)
    offset += typeof op.insert === 'string' ? op.insert.length : 1
  }
  // 先算最终文字大小的下界，避免大量匹配把一个短输入扩成巨型字符串。
  // 图片的占位仅用于索引，其实际JSON开销更大；完整容量仍由原守卫检查。
  const encoder = new TextEncoder(), sizes = new Map()
  const size = value => {
    if (!sizes.has(value)) sizes.set(value, encoder.encode(value).length)
    return sizes.get(value)
  }
  let checkedEnd = 0, checkedImage = 0, removedBytes = 0, changedTotal = 0
  for (let i = 0; i < matches.length; i += 2) {
    const index = matches[i], length = matches[i + 1], end = index + length
    while (checkedImage < images.length && images[checkedImage] < index) checkedImage++
    if (!Number.isSafeInteger(index) || !Number.isSafeInteger(length) || length <= 0 ||
        index < checkedEnd || end > source.length - 1 || (images[checkedImage] ?? Infinity) < end) {
      throw new Error('匹配范围已经变化，请重新查找')
    }
    checkedEnd = end
    const original = source.slice(index, end)
    if (original !== replacement) { removedBytes += size(original); changedTotal++ }
  }
  if (size(source) - removedBytes + size(replacement) * changedTotal > 2 * 1024 * 1024) {
    throw new Error('替换后正文会超过 2 MiB，请缩小范围或替换文字；正文未修改')
  }
  const block = new Set(['header', 'list', 'indent', 'align', 'direction', 'blockquote', 'code-block'])
  let opIndex = 0, opStart = 0, cursor = 0, changed = 0
  const operation = new Delta()
  for (let i = 0; i < matches.length; i += 2) {
    const index = matches[i], length = matches[i + 1], end = index + length
    if (source.slice(index, end) === replacement) continue
    while (opIndex < content.ops.length) {
      const op = content.ops[opIndex]
      const size = typeof op.insert === 'string' ? op.insert.length : 1
      if (opStart + size > index) break
      opStart += size
      opIndex++
    }
    const attributes = Object.fromEntries(Object.entries(content.ops[opIndex]?.attributes ?? {})
      .filter(([key]) => !block.has(key)))
    operation.retain(index - cursor).insert(replacement, attributes).delete(length)
    if (operation.ops.length > 10000) throw new Error('替换内容过于复杂，请缩小查找范围后重试；正文未修改')
    cursor = end
    changed++
  }
  return { operation: operation.chop(), changed }
}

function revealBelowPanel(view, panel, range, previousTop) {
  const rect = range.getBoundingClientRect()
  const top = panel.getBoundingClientRect().bottom + 8, bottom = view.innerHeight - 16
  if (rect.top >= top && rect.bottom <= bottom) return rect.top
  const lastTop = bottom - (rect.bottom - rect.top)
  const target = Math.max(top, Math.min(previousTop ?? rect.top, lastTop))
  if (target !== rect.top) view.scrollBy(0, rect.top - target)
  return target
}

export function createDocumentFind(quill, { Delta, canReplace, onState }) {
  let query = '', caseSensitive = false, matches = new Uint32Array(), current = -1, notice = '', lastState = null, opened = false, selectionSuspended = false
  let contentVersion = 0
  let lostAnchor = null
  let keepWritingSelection = false, applyingMatchSelection = false
  let stopFollowing, pendingRange, matchTop
  const releaseRange = () => { pendingRange = null }
  const revealAfterImage = () => {
    const document = quill.root.ownerDocument
    const panel = document.activeElement?.closest('[data-document-find-panel]')
    if (panel && pendingRange && !pendingRange.collapsed && quill.root.contains(pendingRange.commonAncestorContainer)
        && opened && current >= 0 && !selectionSuspended && !keepWritingSelection) {
      // 只读出原高亮的位置。重新选择会改写正文选区或打断查找框的输入。
      revealBelowPanel(document.defaultView, panel, pendingRange, matchTop)
    }
    return true
  }
  const stopWatchingImages = () => {
    stopFollowing?.()
    stopFollowing = undefined
    releaseRange()
  }
  const rememberWritingFocus = () => {
    if (opened && !applyingMatchSelection) keepWritingSelection = true
  }
  const rememberWritingSelection = () => {
    // Quill's native selection update may still be queued when focus moves to the search input.
    if (opened && keepWritingSelection) quill.getSelection()
  }
  quill.root.addEventListener('focusin', rememberWritingFocus)
  quill.root.addEventListener('focusout', rememberWritingSelection)

  const setMatchSelection = () => {
    applyingMatchSelection = true
    try { quill.setSelection(matches[current * 2], matches[current * 2 + 1], 'silent') }
    finally { applyingMatchSelection = false }
  }
  const publish = () => {
    const next = { query, caseSensitive, count: matches.length / 2, current: current + 1, contentVersion,
      canReplace: opened && canReplace() && !selectionSuspended, matchLost: lostAnchor !== null, notice }
    if (!lastState || Object.keys(next).some(key => next[key] !== lastState[key])) {
      lastState = next
      onState(next)
    }
  }
  const matchAtOrAfter = anchor => {
    const count = matches.length / 2
    let left = 0, right = count
    while (left < right) {
      const middle = Math.floor((left + right) / 2)
      if (matches[middle * 2] < anchor) left = middle + 1
      else right = middle
    }
    return count ? (left < count ? left : 0) : -1
  }
  const recompute = (anchor, expectedEnd) => {
    matches = findDocumentMatches(quill.getContents(), query, caseSensitive)
    current = matchAtOrAfter(anchor)
    lostAnchor = null
    if (expectedEnd !== undefined && (matches[current * 2] !== anchor || matches[current * 2 + 1] !== expectedEnd - anchor)) {
      // 原命中消失时只记住查找位置，等作者主动选定上一处或下一处。
      current = -1
      lostAnchor = anchor
      notice = ''
    }
  }
  const highlightName = 'copage-document-find-current'
  const clearHighlight = () => quill.root.ownerDocument.defaultView?.CSS?.highlights?.delete(highlightName)
  const paint = () => {
    const document = quill.root.ownerDocument, view = document.defaultView
    if (current < 0) { clearHighlight(); return null }
    if (!view?.CSS?.highlights || !view.Highlight || !quill.getLeaf) return null
    const range = document.createRange()
    const boundary = (index, first) => {
      const [leaf, offset] = quill.getLeaf(index)
      if (!leaf?.domNode) return false
      const node = leaf.domNode
      if (node.nodeType === 3) {
        range[first ? 'setStart' : 'setEnd'](node, Math.min(offset, node.data.length))
      } else {
        range[first ? (offset ? 'setStartAfter' : 'setStartBefore') : (offset ? 'setEndAfter' : 'setEndBefore')](node)
      }
      return true
    }
    if (!boundary(matches[current * 2], true) || !boundary(matches[current * 2] + matches[current * 2 + 1], false)) {
      clearHighlight()
      return null
    }
    view.CSS.highlights.set(highlightName, new view.Highlight(range))
    return range
  }
  const select = (followImages = true) => {
    releaseRange()
    if (current < 0) { clearHighlight(); return }
    if (selectionSuspended) return
    const document = quill.root.ownerDocument, focus = document.activeElement
    const highlight = paint()
    let range = highlight
    if (highlight) {
      // 独立高亮不使用输入框/正文的原生选区，不打断用户输入。
      const selection = document.getSelection()
      if (selection?.rangeCount && quill.root.contains(selection.getRangeAt(0).startContainer)) selection.removeAllRanges()
      quill.scrollRectIntoView(highlight.getBoundingClientRect())
    } else {
      setMatchSelection()
      quill.scrollSelectionIntoView()
      const selection = document.getSelection()
      range = selection?.rangeCount ? selection.getRangeAt(0) : null
    }
    const panel = document.querySelector('[data-document-find-panel]')
    if (panel && range) {
      matchTop = revealBelowPanel(document.defaultView, panel, range)
      if (followImages && stopFollowing) pendingRange = highlight ?? range.cloneRange()
    }
    if (focus && focus !== quill.root && focus !== document.body && focus.isConnected) focus.focus({ preventScroll: true })
  }
  const setQuery = (value, sensitive = caseSensitive, selectMatches = true) => {
    // 替换框的组合输入只暂停操作，不改变查找条件或已选择的命中。
    if (value === query && sensitive === caseSensitive && (matches.length || lostAnchor !== null)) {
      selectionSuspended = !selectMatches
      if (!selectionSuspended && !keepWritingSelection) select()
      publish()
      return
    }
    keepWritingSelection = false
    selectionSuspended = !selectMatches
    query = value
    caseSensitive = sensitive
    notice = value.includes('\0') ? '查找文字包含不支持的空字符' : ''
    recompute(0)
    select()
    publish()
  }
  publish()
  return {
    setQuery,
    start(initialQuery) {
      // 每次打开只收集一次待加载的图片。主动查看下一处时，只更新要跟随的范围。
      if (!opened) stopFollowing = followPendingImages(quill.root, revealAfterImage, releaseRange)
      opened = true
      keepWritingSelection = false
      if (typeof initialQuery === 'string') {
        setQuery(initialQuery, false)
        return
      }
      const selection = quill.getSelection()
      const text = selection?.length && selection.length <= 200
        ? quill.getText(selection.index, selection.length) : ''
      if (text && text.length === selection.length && !text.includes('\n') && !text.includes('\0')) {
        query = text
        selectionSuspended = false
        notice = ''
        recompute(selection.index)
        // Overlapping occurrences are omitted. Require the user to choose a match in that case.
        if (matches[current * 2] !== selection.index) current = -1
      } else if (current >= 0 || (!matches.length && lostAnchor === null)) {
        recompute(current >= 0 ? matches[current * 2] : 0)
      }
      select()
      publish()
    },
    pause() {
      stopWatchingImages()
      if (!keepWritingSelection) {
        // 查找框聚焦时 Quill 仍记得旧选区。回到正文不能让它选中删除位置后的邻字。
        if (lostAnchor !== null) quill.setSelection(lostAnchor, 0, 'silent')
        else if (current >= 0 && !selectionSuspended) setMatchSelection()
      }
      clearHighlight()
      opened = false; selectionSuspended = false; matches = new Uint32Array(); current = -1; lostAnchor = null; notice = ''
      publish()
    },
    dispose() {
      stopWatchingImages()
      quill.root.removeEventListener('focusin', rememberWritingFocus)
      quill.root.removeEventListener('focusout', rememberWritingSelection)
      clearHighlight()
    },
    next(step = 1) {
      const count = matches.length / 2
      if (count) {
        keepWritingSelection = false
        if (lostAnchor !== null) {
          current = (matchAtOrAfter(lostAnchor) + (step < 0 ? count - 1 : 0)) % count
          lostAnchor = null
        } else if (current < 0) current = step < 0 ? count - 1 : 0
        else current = (current + step + count) % count
        select()
      }
      publish()
    },
    changed(delta) {
      if (!opened) { publish(); return }
      releaseRange()
      contentVersion++
      if (current >= 0) {
        // 两端紧邻的插入都留在命中之外。仅当整段仍是同一处匹配时才允许单处替换。
        const start = matches[current * 2], end = start + matches[current * 2 + 1]
        recompute(delta.transformPosition(start), delta.transformPosition(end, true))
      } else {
        const awaitingChoice = matches.length > 0 || lostAnchor !== null
        if (lostAnchor !== null) lostAnchor = delta.transformPosition(lostAnchor, true)
        matches = findDocumentMatches(quill.getContents(), query, caseSensitive)
        if (!awaitingChoice && matches.length) current = 0
      }
      if (!selectionSuspended) paint()
      publish()
    },
    refreshSelection: ({ followImages = true } = {}) => { if (!keepWritingSelection) select(followImages) },
    refreshStatus: publish,
    replace(replacement, all = false, review) {
      if (!opened || !canReplace() || selectionSuspended) { notice = '当前不能替换，请确认编辑权限并等待同步或输入完成'; publish(); return }
      if (all && review && (review.contentVersion !== contentVersion || review.query !== query || review.caseSensitive !== caseSensitive)) {
        notice = '正文或查找条件已变化，请核对匹配后重新发起全部替换'
        publish()
        return
      }
      if (!all && current < 0) { notice = matches.length ? '请选择一处匹配再替换' : '没有匹配的文字'; publish(); return }
      try {
        const anchor = current >= 0 ? matches[current * 2] : 0
        if (!all) {
          recompute(anchor, anchor + matches[current * 2 + 1])
          if (current < 0) { clearHighlight(); publish(); return }
        }
        const selected = all ? findDocumentMatches(quill.getContents(), query, caseSensitive)
          : matches.slice(current * 2, current * 2 + 2)
        if (!selected.length) { notice = '没有匹配的文字'; publish(); return }
        const { operation, changed } = documentReplacement(quill.getContents(), selected, replacement, Delta)
        const failure = clipboardPasteError(operation, quill.getContents())
        if (failure) throw new Error(failure.replaceAll('粘贴', '替换').replace('；原选区已保留', '；正文未修改'))
        if (!changed) { notice = '替换文字与原文相同，正文未修改'; publish(); return }
        const history = quill.getModule('history')
        history.cutoff()
        quill.updateContents(operation, 'user')
        history.cutoff()
        recompute(all ? 0 : anchor + replacement.length)
        notice = '已修改 ' + changed + ' 处，请查看保存状态确认同步'
        keepWritingSelection = false
        select()
        publish()
      } catch (error) { notice = error.message || '替换未完成，请检查正文和保存状态后重试'; publish() }
    },
  }
}
