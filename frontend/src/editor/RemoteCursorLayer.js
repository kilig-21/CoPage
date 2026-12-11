const LABEL_DWELL_MS = 2400
const LABEL_MAX_WIDTH = 120
const WRITING_PAUSE_MS = 1000

/** Quill 编辑区内的远端光标覆盖层；不修改正文，也不参与 OT 版本。 */
export default class RemoteCursorLayer {
  constructor(quill) {
    this.quill = quill
    this.cursors = new Map()
    this.element = document.createElement('div')
    this.element.className = 'remote-cursor-layer'
    this.element.setAttribute('aria-hidden', 'true')
    quill.container.appendChild(this.element)
  }

  update(cursor) {
    if (!cursor.visible) {
      this.remove(cursor.clientId)
      return
    }
    let entry = this.cursors.get(cursor.clientId)
    const activity = !entry || entry.receivedIndex !== cursor.index || entry.selectionLength !== cursor.length
    if (!entry) {
      const node = document.createElement('div')
      node.className = 'remote-cursor'
      const label = document.createElement('span')
      label.className = 'remote-cursor-label'
      label.dataset.idle = 'true'
      node.appendChild(label)
      this.element.appendChild(node)
      entry = { node, label }
      this.cursors.set(cursor.clientId, entry)
    }
    entry.index = cursor.index
    entry.receivedIndex = cursor.index
    entry.selectionLength = cursor.length
    entry.seenAt = Date.now()
    entry.node.style.setProperty('--cp-presence-color', cursor.color)
    entry.label.textContent = cursor.nickname
    // A keepalive refreshes expiry without bringing an idle name back over the text.
    if (activity && !this.element.dataset.writing) {
      clearTimeout(entry.hideLabelTimer)
      entry.label.dataset.idle = 'false'
      entry.hideLabelTimer = setTimeout(() => { entry.label.dataset.idle = 'true' }, LABEL_DWELL_MS)
    }
    this.renderOne(entry, this.element.clientWidth)
  }

  setWriting(writing) {
    clearTimeout(this.writingTimer)
    if (!writing) {
      delete this.element.dataset.writing
      return
    }
    if (this.element.dataset.writing) return
    this.element.dataset.writing = 'true'
    // A name hidden by local input needs fresh remote activity before it can reappear.
    for (const { label } of this.cursors.values()) label.dataset.idle = 'true'
  }

  noteLocalEdit() {
    this.setWriting(true)
    this.writingTimer = setTimeout(() => this.setWriting(false), WRITING_PAUSE_MS)
  }

  transform(delta) {
    for (const entry of this.cursors.values()) {
      entry.index = delta.transformPosition(entry.index, true)
    }
    this.render()
  }

  render() {
    if (!this.cursors.size) return
    const width = this.element.clientWidth
    for (const entry of this.cursors.values()) this.renderOne(entry, width)
  }

  renderOne(entry, width) {
    try {
      const index = Math.min(entry.index, Math.max(0, this.quill.getLength() - 1))
      const bounds = this.quill.getBounds(index)
      const spaceBefore = Math.max(0, bounds.left)
      const spaceAfter = Math.max(0, width - bounds.left)
      const alignBefore = spaceAfter < LABEL_MAX_WIDTH && spaceBefore > spaceAfter
      entry.label.dataset.align = alignBefore ? 'before' : 'after'
      entry.label.style.maxInlineSize = `${Math.min(LABEL_MAX_WIDTH, alignBefore ? spaceBefore : spaceAfter)}px`
      entry.node.style.display = ''
      entry.node.style.transform = `translate(${bounds.left}px, ${bounds.top}px)`
      entry.node.style.height = `${Math.max(16, bounds.height || 0)}px`
    } catch {
      entry.node.style.display = 'none'
    }
  }

  expire(now = Date.now()) {
    for (const [clientId, entry] of this.cursors) {
      if (now - entry.seenAt > 60_000) this.remove(clientId)
    }
  }

  remove(clientId) {
    const entry = this.cursors.get(clientId)
    if (!entry) return
    clearTimeout(entry.hideLabelTimer)
    entry.node.remove()
    this.cursors.delete(clientId)
  }

  clear() {
    for (const clientId of this.cursors.keys()) this.remove(clientId)
  }

  destroy() {
    this.setWriting(false)
    this.clear()
    this.element.remove()
  }
}
