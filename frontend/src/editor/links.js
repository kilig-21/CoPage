const INVALID_LINK = '请输入有效网址，如 example.com，也支持邮箱和电话链接。'

export function normalizeDocumentLink(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(INVALID_LINK)
  const text = value.trim()
  if (!text) return ''
  if (text.length > 2048) throw new Error('链接地址最多2048个字符')
  const hostWithPort = /^(?:[^/?#:]+\.[^/?#:]+|localhost):\d+(?:[/?#]|$)/i.test(text)
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(text) && !hostWithPort
  const candidate = text.startsWith('//') ? 'https:' + text : hasScheme ? text : 'https://' + text
  let url
  try { url = new URL(candidate) } catch { throw new Error(INVALID_LINK) }
  if (!['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) throw new Error(INVALID_LINK)
  if (url.protocol === 'mailto:' || url.protocol === 'tel:') {
    if (!url.pathname) throw new Error(INVALID_LINK)
  } else {
    const host = url.hostname
    if (!host || url.username || url.password) throw new Error(INVALID_LINK)
    if (!hasScheme && !host.includes('.') && host !== 'localhost' && !host.startsWith('[')) throw new Error(INVALID_LINK)
    if (!host.startsWith('[') && !host.replace(/\.$/, '').split('.').every(label =>
      /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) throw new Error(INVALID_LINK)
  }
  if (url.href.length > 2048) throw new Error('链接地址最多2048个字符')
  return url.href
}

export function normalizePastedLinks(_node, delta) {
  delta.ops = delta.ops.map(op => {
    if (!op.attributes || !Object.hasOwn(op.attributes, 'link')) return op
    const attributes = { ...op.attributes }
    try { attributes.link = normalizeDocumentLink(attributes.link) } catch { delete attributes.link }
    if (!attributes.link) delete attributes.link
    const { attributes: _old, ...rest } = op
    return Object.keys(attributes).length ? { ...rest, attributes } : rest
  })
  return delta
}

export function transformLinkSelection(range, delta) {
  const index = delta.transformPosition(range.index, false)
  const end = delta.transformPosition(range.index + range.length, true)
  return { index, length: Math.max(0, end - index) }
}

// 合并由粗体等格式拆开的同址片段。混合选区还要保留各段边界。
export function linkTargets(ops) {
  const runs = []
  for (const { insert, attributes } of ops) {
    const address = attributes?.link ?? null
    const length = typeof insert === 'string' ? insert.length : 1
    if (runs.at(-1)?.address === address) runs.at(-1).length += length
    else runs.push({ address, length })
  }
  return runs.length === 1 ? runs[0].address : runs
}

export const editDocumentLinkShortcut = {
  key: 'k',
  shortKey: true,
  handler(range, { format }) {
    const { quill } = this
    if (!quill.isEnabled()) return false
    const Link = quill.constructor.import('formats/link')
    const [link, offset] = quill.scroll.descendant(Link, range.index)
    const tooltip = quill.theme.tooltip
    if (link && offset + range.length <= link.length()) {
      const linkRange = { index: range.index - offset, length: link.length() }
      tooltip.edit('link', Link.formats(link.domNode), linkRange)
      return false
    }
    if (range.length && typeof format.link === 'string') tooltip.edit('link', format.link, range)
    // Snow's later binding removes link formatting when the selection has a link format.
    return !format.link
  },
}

export function configureLinkEditor(quill, visibleTextTop) {
  const tooltip = quill.theme.tooltip
  // Snow 默认以整篇文档为边界。保留它的横向定位，纵向按屏幕内正文空间排布。
  const position = tooltip.position.bind(tooltip)
  const viewport = window.visualViewport
  tooltip.position = reference => {
    const panel = tooltip.root
    panel.style.maxHeight = ''
    const shift = position(reference)
    const pageTop = quill.container.getBoundingClientRect().top
    const start = Math.max(viewport?.offsetTop ?? 0, visibleTextTop()) + 8
    const end = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 8
    const gap = 8
    const above = Math.floor(pageTop + reference.top - start - gap)
    const below = Math.floor(end - pageTop - reference.bottom - gap)
    const height = panel.offsetHeight
    const flip = below < height && above > below
    const available = flip ? above : below
    if (available < height && available >= 44) panel.style.maxHeight = available + 'px'
    const top = flip ? reference.top - panel.offsetHeight - gap : reference.bottom + gap
    panel.style.top = top + quill.root.scrollTop + 'px'
    panel.classList.toggle('ql-flip', flip)
    return shift
  }
  const input = tooltip.textbox
  let editingRange = null
  let returnRange = null
  let originalTargets
  input.setAttribute('aria-label', '链接地址')
  input.maxLength = 2048
  input.setAttribute('data-link', 'https://example.com')
  const error = document.createElement('span')
  error.className = 'editor-link-error'
  error.setAttribute('role', 'alert')
  error.id = 'copage-link-error-' + (globalThis.crypto?.randomUUID?.() ?? Date.now())
  error.hidden = true
  const action = tooltip.root.querySelector('.ql-action')
  const conflict = document.createElement('div')
  conflict.className = 'editor-link-conflict'
  conflict.hidden = true
  const message = document.createElement('span')
  message.setAttribute('role', 'alert')
  message.id = error.id + '-change'
  const review = document.createElement('button')
  review.type = 'button'
  review.textContent = '已核对，继续编辑'
  conflict.append(message, review)
  input.setAttribute('aria-describedby', error.id + ' ' + message.id)
  tooltip.root.append(error, conflict)
  const reposition = () => {
    if (tooltip.root.classList.contains('ql-hidden')) return
    const bounds = quill.getBounds(editingRange ?? tooltip.linkRange ?? quill.selection.savedRange)
    if (bounds) tooltip.position(bounds)
  }
  const clearError = () => { error.hidden = true; error.textContent = ''; input.removeAttribute('aria-invalid') }
  const currentTargets = range => linkTargets(quill.getContents(range.index, range.length).ops)
  const clearConflict = () => {
    conflict.hidden = true
    message.textContent = ''
    action.removeAttribute('aria-disabled')
    action.tabIndex = 0
  }
  const checkTargets = () => {
    if (!editingRange?.length) {
      clearConflict()
      return
    }
    const latest = currentTargets(editingRange)
    if (JSON.stringify(latest) === JSON.stringify(originalTargets)) {
      if (!conflict.hidden) clearConflict()
      return
    }
    clearError()
    action.setAttribute('aria-disabled', 'true')
    action.tabIndex = -1
    const mixed = Array.isArray(latest)
    const text = mixed ? '所选文字的链接范围已变化。请按 Esc 返回正文后重新选择。'
      : latest ? '此处链接已更新。最新地址为 ' + latest : '此处链接已被移除。'
    if (message.textContent !== text) message.textContent = text
    review.hidden = mixed
    conflict.hidden = false
  }
  review.addEventListener('click', () => {
    if (conflict.hidden || !editingRange?.length) return
    originalTargets = currentTargets(editingRange)
    clearConflict()
    reposition()
    input.focus()
  })
  const onInput = () => {
    if (error.hidden) return
    clearError()
    reposition()
  }
  input.addEventListener('input', onInput)
  const save = tooltip.save.bind(tooltip)
  const edit = tooltip.edit.bind(tooltip)
  const show = tooltip.show.bind(tooltip)
  const cancel = tooltip.cancel.bind(tooltip)
  const finishEditing = () => {
    const range = returnRange
    editingRange = null
    returnRange = null
    originalTargets = undefined
    clearConflict()
    clearError()
    return range
  }
  const resumeWriting = range => {
    if (range) quill.setSelection(range.index, range.length, 'silent')
    else tooltip.restoreFocus()
  }
  tooltip.show = () => { finishEditing(); return show() }
  tooltip.cancel = () => {
    const range = finishEditing()
    if (!range) return cancel()
    tooltip.hide()
    resumeWriting(range)
  }
  tooltip.edit = (mode = 'link', preview, targetRange) => {
    // The native selection can be newer than Quill's deferred selectionchange update.
    const [nativeRange] = quill.selection.getRange()
    const writingRange = (quill.hasFocus() ? null : returnRange) ?? nativeRange ?? quill.selection.savedRange
    const range = targetRange ?? tooltip.linkRange ?? writingRange
    editingRange = range ? { index: range.index, length: range.length } : null
    returnRange = mode === 'link' ? writingRange : null
    originalTargets = editingRange && currentTargets(editingRange)
    clearConflict()
    clearError()
    return edit(mode, preview)
  }
  tooltip.save = () => {
    const isLink = tooltip.root.getAttribute('data-mode') === 'link'
    if (isLink) {
      checkTargets()
      if (!conflict.hidden) {
        reposition()
        input.focus()
        return
      }
      try {
        if (!quill.isEnabled()) throw new Error('文档尚未就绪，暂时不能保存链接')
        if (!editingRange?.length) throw new Error('所选文字已被删除，请取消后重新选择链接文字')
        input.value = normalizeDocumentLink(input.value)
        tooltip.linkRange = { ...editingRange }
      } catch (invalid) {
        error.textContent = invalid.message
        error.hidden = false
        input.setAttribute('aria-invalid', 'true')
        input.focus()
        reposition()
        return
      }
    }
    const range = finishEditing()
    save()
    if (isLink) resumeWriting(range)
  }
  const remove = tooltip.root.querySelector('.ql-remove')
  for (const button of [action, remove]) {
    button.setAttribute('role', 'button')
    button.tabIndex = 0
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click() }
    })
  }
  remove.setAttribute('aria-label', '移除链接')
  const updateAction = () => action.setAttribute('aria-label', tooltip.root.classList.contains('ql-editing') ? '保存链接' : '编辑链接')
  const observer = new MutationObserver(updateAction)
  observer.observe(tooltip.root, { attributes: true, attributeFilter: ['class'] })
  updateAction()
  const dismissFromControl = event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    tooltip.cancel()
  }
  const enterPreview = event => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing ||
      event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !quill.isEnabled() ||
      tooltip.root.classList.contains('ql-hidden') || tooltip.root.classList.contains('ql-editing')) return
    const range = quill.getSelection()
    if (range?.length !== 0 || !quill.getFormat(range).link) return
    event.preventDefault()
    returnRange = range
    action.focus()
  }
  tooltip.root.addEventListener('keydown', dismissFromControl)
  // Quill's built-in Tab can insert text before later keyboard bindings get a turn.
  quill.root.addEventListener('keydown', enterPreview, true)
  window.addEventListener('resize', reposition)
  viewport?.addEventListener('resize', reposition)
  return {
    transform(delta) {
      if (editingRange) editingRange = transformLinkSelection(editingRange, delta)
      if (returnRange) returnRange = transformLinkSelection(returnRange, delta)
      if (tooltip.linkRange) tooltip.linkRange = transformLinkSelection(tooltip.linkRange, delta)
      if (tooltip.root.classList.contains('ql-hidden')) return
      if (editingRange) checkTargets()
      else if (!tooltip.root.classList.contains('ql-editing') && tooltip.linkRange &&
          currentTargets(tooltip.linkRange) !== tooltip.preview.textContent) {
        // 预览中的移除按钮直接写入正文，不能继续操作旧地址。
        const focused = tooltip.root.contains(document.activeElement)
        delete tooltip.linkRange
        tooltip.hide()
        const range = finishEditing()
        if (focused) resumeWriting(range)
        return
      }
      reposition()
    },
    dispose() {
      observer.disconnect()
      input.removeEventListener('input', onInput)
      tooltip.root.removeEventListener('keydown', dismissFromControl)
      quill.root.removeEventListener('keydown', enterPreview, true)
      window.removeEventListener('resize', reposition)
      viewport?.removeEventListener('resize', reposition)
    },
  }
}
