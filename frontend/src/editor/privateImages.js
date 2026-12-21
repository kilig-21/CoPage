const managedPath = /^(?:\/[^/?#]+)+\/(images\/\d{4}\/(?:0[1-9]|1[0-2])\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|gif|webp))$/
export const IMAGE_REFERENCE = 'data-copage-image'
export const IMAGE_PENDING = 'data-copage-image-pending'
const registered = new WeakSet()

export function privateImagePath(reference) {
  if (typeof reference !== 'string' || !reference.includes('/images/')) return null
  try {
    const url = new URL(reference)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
    const match = managedPath.exec(url.pathname)
    return match ? '/' + match[1] : null
  } catch { return null }
}

export function registerPrivateImageBlot(Quill) {
  if (registered.has(Quill)) return
  const Image = Quill.import('formats/image')
  class PrivateImage extends Image {
    static create(value) {
      if (!privateImagePath(value)) return super.create(value)
      const node = super.create()
      node.setAttribute(IMAGE_REFERENCE, value)
      node.setAttribute(IMAGE_PENDING, '')
      return node
    }
    static value(node) {
      return node.getAttribute(IMAGE_REFERENCE) ?? super.value(node)
    }
    html() {
      const reference = this.domNode.getAttribute(IMAGE_REFERENCE)
      if (!reference) return this.domNode.outerHTML
      // 剪贴板需要原图引用，不能复制随渲染节点销毁的 blob 地址。
      // 在 template 的非活动文档中序列化，复制时不直接请求存储地址。
      const template = this.domNode.ownerDocument.createElement('template')
      const image = template.content.ownerDocument.createElement('img')
      image.setAttribute('src', reference)
      for (const name of ['alt', 'width', 'height']) {
        const value = this.domNode.getAttribute(name)
        if (value !== null) image.setAttribute(name, value)
      }
      return image.outerHTML
    }
  }
  Quill.register('formats/image', PrivateImage, true)
  registered.add(Quill)
}

export function followPendingImages(editor, realign, onInteraction) {
  const pending = new Set()
  for (const image of editor.querySelectorAll('img[' + IMAGE_REFERENCE + ']')) {
    // Without a src, complete is already true while the private request is pending.
    if (image.hasAttribute(IMAGE_PENDING) || !image.complete) pending.add(image)
  }
  if (!pending.size) return

  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true, passive: true }
  let frame
  function stop() {
    controller.abort()
    cancelAnimationFrame(frame)
  }
  function settled(event) {
    if (!pending.delete(event.target) || frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      if (!realign() || !pending.size) stop()
    })
  }
  editor.addEventListener('load', settled, options)
  editor.addEventListener('error', settled, options)
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown', 'beforeinput', 'compositionstart']) {
    window.addEventListener(type, onInteraction ?? stop, options)
  }
  return stop
}

export function loadPrivateImages(container, request, onIssue) {
  const byPath = new Map()
  let active = 0
  let stopped = false
  let lastCount = 0
  let retrying = false

  function report() {
    if (!onIssue || stopped) return
    let count = 0
    let busy = false
    for (const entry of byPath.values()) {
      if (entry.state === 'failed' || entry.retrying) count++
      if (entry.retrying) busy = true
    }
    if (lastCount === count && retrying === busy) return
    lastCount = count
    retrying = busy
    onIssue(count ? { count, retrying, retry } : null)
  }

  function retry() {
    if (stopped || retrying) return
    for (const entry of byPath.values()) {
      if (entry.state !== 'failed') continue
      entry.state = 'queued'
      entry.retrying = true
      for (const node of entry.nodes) node.setAttribute(IMAGE_PENDING, '')
    }
    refresh()
  }

  function refresh() {
    if (stopped) return
    const nodes = new Map()
    for (const node of container.querySelectorAll('img[' + IMAGE_REFERENCE + ']')) {
      const path = privateImagePath(node.getAttribute(IMAGE_REFERENCE))
      if (!path) continue
      if (!nodes.has(path)) nodes.set(path, new Set())
      nodes.get(path).add(node)
    }
    for (const [path, entry] of byPath) {
      if (!nodes.has(path)) {
        entry.controller.abort()
        if (entry.url) URL.revokeObjectURL(entry.url)
        byPath.delete(path)
      }
    }
    for (const [path, images] of nodes) {
      let entry = byPath.get(path)
      if (!entry) {
        entry = { controller: new AbortController(), state: 'queued' }
        byPath.set(path, entry)
      }
      entry.nodes = images
      render(entry)
    }
    report()
    start()
  }

  function render(entry) {
    for (const node of entry.nodes) {
      if (!node.hasAttribute(IMAGE_PENDING)) continue
      if (entry.state === 'loaded') {
        node.removeAttribute(IMAGE_PENDING)
        node.src = entry.url
      } else if (entry.state === 'failed') {
        node.removeAttribute(IMAGE_PENDING)
        node.dispatchEvent(new Event('error'))
      }
    }
  }

  // HTTP 成功仍可能拿到截断的图片。以正文节点实际加载结果结束重试。
  function imageSettled({ target, type }) {
    const entry = byPath.get(privateImagePath(target.getAttribute?.(IMAGE_REFERENCE)))
    if (!entry?.url || target.src !== entry.url || !entry.nodes.has(target)) return
    if (type === 'error') {
      entry.state = 'failed'
      URL.revokeObjectURL(entry.url)
      entry.url = null
      for (const node of entry.nodes) node.removeAttribute('src')
    }
    entry.retrying = false
    report()
  }

  function start() {
    if (stopped) return
    for (const [path, entry] of byPath) {
      if (active >= 4) break
      if (entry.state !== 'queued') continue
      entry.state = 'loading'
      active++
      Promise.resolve().then(() => request.get(path, { responseType: 'blob', signal: entry.controller.signal }))
        .then(blob => {
          if (entry.controller.signal.aborted) return
          if (!(blob instanceof Blob) || !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(blob.type)) {
            throw new Error('图片响应格式无效')
          }
          entry.url = URL.createObjectURL(blob)
          entry.state = 'loaded'
          render(entry)
        }).catch(() => {
          if (entry.controller.signal.aborted) return
          entry.state = 'failed'
          entry.retrying = false
          render(entry)
          report()
        }).finally(() => {
          active--
          start()
        })
    }
  }

  const observer = new MutationObserver(refresh)
  observer.observe(container, { childList: true, subtree: true })
  if (onIssue) {
    container.addEventListener('load', imageSettled, true)
    container.addEventListener('error', imageSettled, true)
  }
  refresh()
  return () => {
    stopped = true
    observer.disconnect()
    if (onIssue) {
      container.removeEventListener('load', imageSettled, true)
      container.removeEventListener('error', imageSettled, true)
    }
    for (const entry of byPath.values()) {
      entry.controller.abort()
      if (entry.url) URL.revokeObjectURL(entry.url)
    }
    byPath.clear()
  }
}
