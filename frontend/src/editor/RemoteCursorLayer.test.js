import assert from 'node:assert/strict'
import test from 'node:test'
import RemoteCursorLayer from './RemoteCursorLayer.js'

class FakeElement {
  constructor() {
    this.children = []
    this.dataset = {}
    this.clientWidth = 200
    this.style = { setProperty: (name, value) => { this.style[name] = value } }
  }
  appendChild(child) {
    this.children.push(child)
    child.parent = this
  }
  setAttribute(name, value) { this[name] = value }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this)
  }
}

test('远端光标用纯文本名字绘制，跟随 Delta 位移并可隐藏/过期', () => {
  const oldDocument = globalThis.document
  globalThis.document = { createElement: () => new FakeElement() }
  try {
    const container = new FakeElement()
    const quill = { container, getLength: () => 5,
      getBounds: (index) => ({ left: index * 10, top: 20, height: 18 }) }
    const layer = new RemoteCursorLayer(quill)
    layer.update({ clientId: 'peer', index: 1, visible: true,
      color: '#2563eb', nickname: '<img src=x onerror=alert(1)>' })
    const entry = layer.cursors.get('peer')
    assert.equal(entry.label.textContent, '<img src=x onerror=alert(1)>')
    assert.equal(entry.node.style.transform, 'translate(10px, 20px)')
    assert.equal(entry.label.dataset.align, 'after')
    layer.transform({ transformPosition: (index) => index + 2 })
    assert.equal(entry.node.style.transform, 'translate(30px, 20px)')
    layer.element.clientWidth = 52
    layer.render()
    assert.equal(entry.label.dataset.align, 'before')
    assert.equal(entry.label.style.maxInlineSize, '30px')
    assert.equal(entry.node.style.transform, 'translate(30px, 20px)')
    layer.expire(entry.seenAt + 60_001)
    assert.equal(layer.cursors.size, 0)
    layer.update({ clientId: 'peer', index: 1, visible: true, color: '#2563eb', nickname: '同学' })
    layer.update({ clientId: 'peer', visible: false })
    assert.equal(layer.cursors.size, 0)
    layer.destroy()
    assert.equal(container.children.length, 0)
  } finally {
    globalThis.document = oldDocument
  }
})

test('姓名随光标活动显示，原位置保活和本地位移不会重新显示', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const oldDocument = globalThis.document
  globalThis.document = { createElement: () => new FakeElement() }
  try {
    const container = new FakeElement()
    const layer = new RemoteCursorLayer({ container, getLength: () => 10,
      getBounds: index => ({ left: index * 10, top: 20, height: 18 }) })
    const update = (index, length = 0) => layer.update({ clientId: 'peer', index, length, visible: true,
      color: '#2563eb', nickname: '校对员' })
    update(1)
    const entry = layer.cursors.get('peer')
    assert.equal(entry.label.dataset.idle, 'false')
    mock.timers.tick(2000)
    update(2)
    mock.timers.tick(2399)
    assert.equal(entry.label.dataset.idle, 'false')
    mock.timers.tick(1)
    assert.equal(entry.label.dataset.idle, 'true')
    layer.transform({ transformPosition: index => index + 1 })
    assert.equal(entry.node.style.transform, 'translate(30px, 20px)')
    assert.equal(entry.label.dataset.idle, 'true')
    update(2)
    assert.equal(entry.label.dataset.idle, 'true')
    update(2, 1)
    assert.equal(entry.label.dataset.idle, 'false')
    layer.destroy()
    mock.timers.tick(2500)
    assert.equal(entry.label.dataset.idle, 'false')
    assert.equal(container.children.length, 0)
  } finally {
    globalThis.document = oldDocument
  }
})

test('本地组字和连续编辑收起姓名，停笔后只响应同伴的新位置', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const oldDocument = globalThis.document
  globalThis.document = { createElement: () => new FakeElement() }
  try {
    const container = new FakeElement()
    const layer = new RemoteCursorLayer({ container, getLength: () => 10,
      getBounds: index => ({ left: index * 10, top: 20, height: 18 }) })
    const update = index => layer.update({ clientId: 'peer', index, visible: true,
      color: '#2563eb', nickname: '校对员' })

    update(1)
    const entry = layer.cursors.get('peer')
    layer.setWriting(true)
    mock.timers.tick(5000)
    update(2)
    assert.equal(layer.element.dataset.writing, 'true')
    assert.equal(entry.label.dataset.idle, 'true')
    assert.equal(entry.node.style.transform, 'translate(20px, 20px)')

    layer.noteLocalEdit()
    mock.timers.tick(700)
    layer.noteLocalEdit()
    mock.timers.tick(999)
    assert.equal(layer.element.dataset.writing, 'true')
    mock.timers.tick(1)
    assert.equal(layer.element.dataset.writing, undefined)
    update(2)
    assert.equal(entry.label.dataset.idle, 'true')
    update(3)
    assert.equal(entry.label.dataset.idle, 'false')

    layer.noteLocalEdit()
    layer.destroy()
    assert.equal(layer.element.dataset.writing, undefined)
    assert.equal(container.children.length, 0)
  } finally {
    globalThis.document = oldDocument
  }
})
