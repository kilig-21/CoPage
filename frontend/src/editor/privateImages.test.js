import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { IMAGE_PENDING, IMAGE_REFERENCE, loadPrivateImages, privateImagePath, registerPrivateImageBlot } from './privateImages.js'

const key = 'images/2026/11/11111111-1111-1111-1111-111111111111.png'
const savedReference = 'https://images.example.invalid/collab/' + key

test('private image references map to an authenticated relative API path', () => {
  assert.equal(privateImagePath(savedReference), '/' + key)
  for (const reference of [
    'blob:https://frontend.example.invalid/' + key,
    'https://images.example.invalid/' + key,
    savedReference + '?untrusted=1',
    savedReference + '#untrusted',
    savedReference.replace('https://', 'https://user@'),
    savedReference.replace('/11/', '/19/'),
    savedReference.replace('/11/', '/11%2Fanother/'),
    'https://another.example.invalid/cover.png',
  ]) assert.equal(privateImagePath(reference), null)
})

test('private Quill embeds retain the saved URL when their image source is replaced by a blob', () => {
  class BaseImage {
    static create(src) {
      const attributes = new Map()
      return { src, setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key) ?? null }
    }
    static value(node) { return node.src }
  }
  let Image
  const quill = {
    import: () => BaseImage,
    register(path, definition) {
      assert.equal(path, 'formats/image')
      Image = definition
    },
  }
  registerPrivateImageBlot(quill)
  const node = Image.create(savedReference)
  assert.equal(node.src, undefined)
  assert.equal(node.getAttribute(IMAGE_REFERENCE), savedReference)
  assert.equal(node.getAttribute(IMAGE_PENDING), '')
  node.src = 'blob:https://frontend.example.invalid/preview'
  assert.equal(Image.value(node), savedReference)
  const external = 'https://another.example.invalid/cover.png'
  assert.equal(Image.value(Image.create(external)), external)
})

function imageNode(reference = savedReference) {
  const attributes = new Map([[IMAGE_REFERENCE, reference], [IMAGE_PENDING, '']])
  return {
    setAttribute: (name, value) => attributes.set(name, value),
    getAttribute: name => attributes.get(name) ?? null,
    hasAttribute: name => attributes.has(name),
    removeAttribute: name => attributes.delete(name),
    dispatchEvent: () => true,
  }
}

function imageLoader(t, nodes) {
  const originalObserver = globalThis.MutationObserver
  let onMutation
  globalThis.MutationObserver = class {
    constructor(callback) { onMutation = callback }
    observe() {}
    disconnect() { onMutation = null }
  }
  t.after(() => {
    if (originalObserver) globalThis.MutationObserver = originalObserver
    else delete globalThis.MutationObserver
  })

  const reads = []
  const notices = []
  const listeners = new Map()
  const dispose = loadPrivateImages({
    querySelectorAll: () => nodes,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
  }, {
    get(path, { signal }) {
      const { promise, resolve, reject } = Promise.withResolvers()
      reads.push({ path, signal, resolve, reject })
      return promise
    },
  }, notice => notices.push(notice))
  t.after(dispose)
  return {
    reads,
    notices,
    notice: () => notices.at(-1),
    loaded: target => listeners.get('load')({ target, type: 'load' }),
    replaceNodes(next) {
      nodes = next
      onMutation()
    },
    dispose,
  }
}

test('retry counts distinct failed paths and refreshes each one once without refetching loaded images', async t => {
  const first = imageNode()
  const duplicate = imageNode()
  const secondReference = savedReference.replace('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')
  const second = imageNode(secondReference)
  const loaded = imageNode(secondReference.replace('.png', '.webp'))
  const loader = imageLoader(t, [first, duplicate, second, loaded])
  const image = new Blob(['image data'], { type: 'image/png' })

  await settle()
  assert.deepEqual(loader.reads.map(({ path }) => path), [
    privateImagePath(savedReference),
    privateImagePath(secondReference),
    privateImagePath(loaded.getAttribute(IMAGE_REFERENCE)),
  ])
  loader.reads[0].reject(new Error('503'))
  loader.reads[1].reject(new Error('503'))
  loader.reads[2].resolve(image)
  await settle()
  const notice = loader.notice()
  assert.equal(notice.count, 2)
  assert.equal(notice.retrying, false)
  assert.match(loaded.src, /^blob:/)
  const loadedSource = loaded.src

  notice.retry()
  notice.retry()
  await settle()
  assert.equal(loader.notice().retrying, true)
  assert.deepEqual(loader.reads.slice(3).map(({ path }) => path), [
    privateImagePath(savedReference),
    privateImagePath(secondReference),
  ])
  loader.reads[3].resolve(image)
  loader.reads[4].reject(new Error('503'))
  await settle()
  assert.match(first.src, /^blob:/)
  assert.equal(loader.notice().retrying, true)
  loader.loaded(first)
  assert.equal(duplicate.src, first.src)
  assert.equal(loaded.src, loadedSource)
  assert.equal(loader.notice().count, 1)
  assert.equal(loader.notice().retrying, false)

  loader.notice().retry()
  await settle()
  assert.deepEqual(loader.reads.slice(5).map(({ path }) => path), [privateImagePath(secondReference)])
  loader.reads[5].resolve(image)
  await settle()
  assert.match(second.src, /^blob:/)
  loader.loaded(second)
  assert.equal(loader.notice(), null)
})

test('removing the last reference cancels its retry and clears the notice', async t => {
  const first = imageNode()
  const duplicate = imageNode()
  const loader = imageLoader(t, [first, duplicate])

  await settle()
  loader.reads[0].reject(new Error('503'))
  await settle()
  const failed = loader.notice()
  assert.equal(failed.count, 1)
  loader.replaceNodes([duplicate])
  assert.equal(loader.notice().count, 1)

  failed.retry()
  await settle()
  assert.equal(loader.notice().retrying, true)
  loader.replaceNodes([])
  assert.equal(loader.reads[1].signal.aborted, true)
  assert.equal(loader.notice(), null)

  const updates = loader.notices.length
  failed.retry()
  loader.reads[1].resolve(new Blob(['late image'], { type: 'image/png' }))
  await settle()
  assert.equal(loader.reads.length, 2)
  assert.equal(loader.notices.length, updates)
  assert.equal(duplicate.src, undefined)
})

test('disposing the image loader prevents retry callbacks from updating the old document', async t => {
  const node = imageNode()
  const loader = imageLoader(t, [node])

  await settle()
  loader.reads[0].reject(new Error('503'))
  await settle()
  const retry = loader.notice().retry
  retry()
  await settle()
  assert.equal(loader.notice().retrying, true)

  loader.dispose()
  const updates = loader.notices.length
  assert.equal(loader.reads[1].signal.aborted, true)
  retry()
  loader.reads[1].resolve(new Blob(['late image'], { type: 'image/png' }))
  await settle()
  assert.equal(loader.reads.length, 2)
  assert.equal(loader.notices.length, updates)
  assert.equal(node.src, undefined)
})
