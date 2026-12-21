import test from 'node:test'
import assert from 'node:assert/strict'
import Delta from 'quill-delta'
import { findDocumentMatches, documentReplacement, createDocumentFind } from './documentFind.js'

test('文字查找跨格式但不跨图片，索引包含图片和emoji的UTF-16长度', () => {
  const content = new Delta().insert('😀甲', { bold: true }).insert('乙甲乙').insert({ image: 'https://example.com/a.png' })
    .insert('甲乙\n')
  assert.deepEqual([...findDocumentMatches(content, '甲乙')], [2, 2, 4, 2, 7, 2])
  assert.deepEqual([...findDocumentMatches(content, '乙甲乙')], [3, 3])
  assert.deepEqual([...findDocumentMatches(content, '乙甲')], [3, 2])
  assert.deepEqual([...findDocumentMatches(content, '乙甲乙甲')], [])
})

test('特殊符号按原文查找，大小写可选，不选择文档结构末尾换行', () => {
  const content = new Delta().insert('Word word .* [x] Word\n')
  assert.deepEqual([...findDocumentMatches(content, 'word')], [0, 4, 5, 4, 17, 4])
  assert.deepEqual([...findDocumentMatches(content, 'Word', true)], [0, 4, 17, 4])
  assert.deepEqual([...findDocumentMatches(content, '.* [x]')], [10, 6])
  assert.deepEqual([...findDocumentMatches(content, '\n')], [])
  assert.deepEqual([...findDocumentMatches(new Delta().insert('甲\n乙\n'), '甲\n乙')], [0, 3])
  assert.deepEqual([...findDocumentMatches(content, '')], [])
})

test('全部替换只处理原匹配，保留首字符格式、图片和未选中文字', () => {
  const content = new Delta().insert('甲', { bold: true, color: '#ff0000' }).insert('乙')
    .insert({ image: 'https://example.com/a.png' }, { alt: '测试' }).insert('甲乙', { italic: true }).insert('\n')
  const ranges = findDocumentMatches(content, '甲乙')
  const result = documentReplacement(content, ranges, '甲乙新', Delta)
  assert.equal(result.changed, 2)
  assert.deepEqual(content.compose(result.operation).ops, [
    { insert: '甲乙新', attributes: { bold: true, color: '#ff0000' } },
    { insert: { image: 'https://example.com/a.png' }, attributes: { alt: '测试' } },
    { insert: '甲乙新', attributes: { italic: true } }, { insert: '\n' },
  ])
})

test('空替换删除文字，完全相同的替换不改格式或产生操作', () => {
  const content = new Delta().insert('甲', { bold: true }).insert('乙甲乙\n')
  const ranges = findDocumentMatches(content, '甲乙')
  const unchanged = documentReplacement(content, ranges, '甲乙', Delta)
  assert.equal(unchanged.changed, 0)
  assert.deepEqual(unchanged.operation.ops, [])
  const deleted = documentReplacement(content, ranges, '', Delta)
  assert.deepEqual(content.compose(deleted.operation).ops, [{ insert: '\n' }])
})

test('非法范围不能覆盖图片或末尾换行，空字符拒绝且原文不变', () => {
  const content = new Delta().insert('甲').insert({ image: 'https://example.com/a.png' }).insert('乙\n')
  const before = JSON.stringify(content)
  for (const ranges of [[0, 2], [3, 1], [0, 0], [2, 1, 0, 1]]) {
    assert.throws(() => documentReplacement(content, ranges, '新', Delta), /匹配范围已经变化/)
  }
  assert.throws(() => documentReplacement(content, [0, 1], '\0', Delta), /空字符/)
  assert.equal(JSON.stringify(content), before)
})

test('大量相邻匹配合并为单次操作，不丢失文字或递归替换新文本', () => {
  const content = new Delta().insert('a'.repeat(100000) + '\n')
  const matches = findDocumentMatches(content, 'a')
  assert.equal(matches.length / 2, 100000)
  const { operation, changed } = documentReplacement(content, matches, 'aa', Delta)
  assert.equal(changed, 100000)
  assert.equal(operation.ops.length, 2)
  assert.equal(content.compose(operation).ops[0].insert, 'a'.repeat(200000) + '\n')
})

test('连字符、路径、反斜杠和占位符按字面查找', () => {
  const query = 'foo-bar /path/ \\ $1? [x]'
  const content = new Delta().insert(query + '\n')
  assert.deepEqual([...findDocumentMatches(content, query)], [0, query.length])
})

test('合法正文的全部替换超出单次片段上限时原文保持不变', () => {
  const content = new Delta()
  for (let i = 0; i < 4000; i++) content.insert('a', { bold: true }).insert('b', { italic: true })
  content.insert('\n')
  assert.ok(content.ops.length <= 10000)
  const before = JSON.stringify(content)
  assert.throws(() => documentReplacement(content, findDocumentMatches(content, 'a'), '新', Delta), /过于复杂.*正文未修改/)
  assert.equal(JSON.stringify(content), before)
})

function findFixture(canReplace = () => true, initialText = '目标 目标\n') {
  const body = {}, document = { body, activeElement: body, querySelector: () => null, getSelection: () => null }
  const root = Object.assign(new EventTarget(), { ownerDocument: document, querySelectorAll: () => [] })
  let content = new Delta().insert(initialText), selection = null, state = null
  const applied = []
  const quill = {
    root,
    getContents: () => content,
    getSelection: () => selection,
    getText: (index, length) => content.ops.map(op => op.insert).join('').slice(index, index + length),
    setSelection: (index, length) => { selection = { index, length } },
    scrollSelectionIntoView() {},
    getModule: () => ({ cutoff() {} }),
    updateContents: (operation, source) => { content = content.compose(operation); applied.push({ operation, source }) },
  }
  const finder = createDocumentFind(quill, { Delta, canReplace, onState: value => { state = value } })
  return { quill, finder, applied, state: () => state }
}

test('关闭后重新查找时，计数对应实际正文选区', () => {
  const { quill, finder, state } = findFixture()
  finder.start(); finder.setQuery('目标'); finder.next()
  assert.equal(quill.getSelection().index, 3)
  finder.pause(); finder.start()
  assert.equal(state().current, 2)
  assert.deepEqual(quill.getSelection(), { index: 3, length: 2 })
})

test('关闭查找保留较新的正文光标，主动跳到下一处时仍可选中匹配', () => {
  const { quill, finder } = findFixture()
  const setSelection = quill.setSelection
  quill.setSelection = (...args) => {
    setSelection(...args)
    quill.root.dispatchEvent(new Event('focusin'))
  }
  finder.start(); finder.setQuery('目标')
  quill.setSelection(5, 0)
  finder.refreshSelection()
  finder.pause()
  assert.deepEqual(quill.getSelection(), { index: 5, length: 0 })

  finder.start()
  quill.setSelection(5, 0)
  finder.next()
  finder.pause()
  assert.deepEqual(quill.getSelection(), { index: 3, length: 2 })
})

test('首开查找保留第二处选中的文字，替换当前只修改这一处', () => {
  const { quill, finder, state } = findFixture()
  quill.setSelection(3, 2)
  finder.start()
  assert.equal(state().query, '目标')
  assert.equal(state().current, 2)
  finder.replace('已核对')
  assert.equal(quill.getContents().ops[0].insert, '目标 已核对\n')
})

test('替换框组合输入、前文和两端插入以及格式变化不切换原命中', () => {
  const { quill, finder, state } = findFixture()
  finder.start('目标'); finder.next()
  finder.setQuery('目标', false, false)
  assert.equal(state().canReplace, false)
  const remote = new Delta().insert('序言').retain(3).insert('目标').retain(2, { bold: true }).insert('目标')
  quill.updateContents(remote, 'api')
  finder.changed(remote)
  finder.setQuery('目标', false, true)
  assert.equal(state().current, 3)
  finder.replace('新')
  assert.equal(quill.getText(0, 20), '序言目标 目标新目标\n')
})

test('同伴删掉当前项后不自动选择相邻匹配，前后导航从原位置继续', () => {
  for (const step of [-1, 1]) {
    const { quill, finder, state, applied } = findFixture(() => true, '甲目标乙目标丙目标丁目标\n')
    finder.start('目标'); finder.next()
    const remote = new Delta().retain(4).delete(2)
    quill.updateContents(remote, 'api')
    finder.changed(remote)
    assert.equal(state().matchLost, true)
    assert.equal(state().current, 0)
    finder.setQuery('目标', false, false); finder.setQuery('目标', false, true)
    finder.replace('新')
    assert.equal(applied.length, 1)
    finder.next(step)
    assert.equal(state().current, step < 0 ? 1 : 2)
    assert.equal(state().matchLost, false)
  }
})

test('原命中消失且暂时无匹配时，后续新增的相同文字也需主动选定', () => {
  const { quill, finder, state } = findFixture(() => true, '目标\n')
  finder.start('目标')
  for (const operation of [new Delta().delete(2), new Delta().insert('目标')]) {
    quill.updateContents(operation, 'api')
    finder.changed(operation)
    assert.equal(state().current, 0)
    assert.equal(state().matchLost, true)
  }
  finder.next()
  assert.equal(state().current, 1)
})

test('关闭查找时收拢已删除命中的选区，同时尊重后来的写作位置', () => {
  for (const moved of [false, true]) {
    const { quill, finder } = findFixture(() => true, '目标 目标 邻字\n')
    quill.setSelection(3, 2)
    finder.start()
    const remote = new Delta().insert('新').retain(3).delete(2)
    quill.updateContents(remote, 'api')
    finder.changed(remote)
    if (moved) {
      quill.root.dispatchEvent(new Event('focusin'))
      quill.setSelection(1, 0)
    }
    finder.pause()
    assert.deepEqual(quill.getSelection(), { index: moved ? 1 : 4, length: 0 })
  }
})

test('全部替换未写入时仍需重新选择失效的单处目标', () => {
  const { quill, finder, state, applied } = findFixture()
  finder.start('目标'); finder.next()
  const remote = new Delta().retain(3).delete(2)
  quill.updateContents(remote, 'api')
  finder.changed(remote)
  for (const replacement of ['目标', '\0']) {
    finder.replace(replacement, true, state())
    assert.equal(state().matchLost, true)
    assert.equal(state().current, 0)
    finder.replace('新')
    assert.equal(applied.length, 1)
  }
})

test('提交前重新核对原范围时不跳到其他命中', () => {
  const { quill, finder, state } = findFixture()
  finder.start('目标')
  quill.updateContents(new Delta().delete(2), 'api')
  finder.replace('新')
  assert.equal(state().current, 0)
  assert.equal(quill.getText(0, 20), ' 目标\n')
})

test('选区属于被省略的重叠匹配时，明确选中匹配之前不能替换当前', () => {
  const { quill, finder, applied, state } = findFixture(() => true, '哈哈哈哈\n')
  quill.setSelection(1, 2)
  finder.start()
  assert.equal(state().count, 2)
  assert.equal(state().current, 0)
  assert.deepEqual(quill.getSelection(), { index: 1, length: 2 })
  finder.replace('改')
  assert.equal(applied.length, 0)
  assert.equal(state().notice, '请选择一处匹配再替换')
  const remote = new Delta().insert('甲')
  quill.updateContents(remote, 'api')
  finder.changed(remote)
  assert.equal(state().current, 0)
  finder.next(-1)
  assert.equal(state().current, 2)
  finder.replace('改')
  assert.equal(quill.getContents().ops[0].insert, '甲哈哈改\n')
})

test('替换再次核对就绪条件，阻止过期按钮提交；放行后使用用户编辑来源', () => {
  let ready = false
  const { quill, finder, state, applied } = findFixture(() => ready)
  finder.start(); finder.setQuery('目标'); finder.replace('新', true)
  assert.equal(applied.length, 0)
  assert.equal(quill.getContents().ops[0].insert, '目标 目标\n')
  assert.equal(state().canReplace, false)
  ready = true
  finder.refreshStatus(); finder.replace('新', true)
  assert.equal(applied.length, 1)
  assert.equal(applied[0].source, 'user')
  assert.equal(quill.getContents().ops[0].insert, '新 新\n')
})

test('大量匹配扩张超正文上限时，在构造巨型结果前拒绝且不修改原文', () => {
  const content = new Delta().insert('a'.repeat(100000) + '\n')
  const before = JSON.stringify(content)
  assert.throws(() => documentReplacement(content, findDocumentMatches(content, 'a'), '文'.repeat(10000), Delta), /正文会超过 2 MiB/)
  assert.equal(JSON.stringify(content), before)
})

test('全部替换的确认在正文或匹配条件改变后失效，即使匹配数量相同', () => {
  const { quill, finder, state, applied } = findFixture()
  finder.start()
  finder.setQuery('目标')
  const beforeEdit = state()
  const remote = new Delta().retain(2).insert('备注')
  quill.updateContents(remote, 'api')
  finder.changed(remote)
  assert.equal(state().count, beforeEdit.count)
  finder.replace('', true, beforeEdit)
  assert.equal(applied.length, 1)
  assert.match(state().notice, /已变化/)

  const beforeFilter = state()
  finder.setQuery('目标', true)
  finder.replace('已核对', true, beforeFilter)
  assert.equal(applied.length, 1)
  finder.replace('已核对', true, state())
  assert.equal(applied.length, 2)
  assert.equal(quill.getContents().ops[0].insert, '已核对备注 已核对\n')
})

test('查找框输入期间更新匹配但不移动正文选区或提交替换，结束后才定位', () => {
  const { quill, finder, state, applied } = findFixture()
  finder.start()
  finder.setQuery('目标', false, false)
  assert.equal(state().count, 2)
  assert.equal(quill.getSelection(), null)
  assert.equal(state().canReplace, false)
  finder.replace('新', true)
  assert.equal(applied.length, 0)
  finder.refreshSelection()
  assert.equal(quill.getSelection(), null)
  finder.setQuery('目标', false, true)
  assert.deepEqual(quill.getSelection(), { index: 0, length: 2 })
  assert.equal(state().canReplace, true)
})

function positionedFind(rect) {
  const fixture = findFixture(), scrolled = [], document = fixture.quill.root.ownerDocument
  document.defaultView = { innerHeight: 480, scrollBy: (_, offset) => scrolled.push(offset) }
  document.querySelector = () => ({ getBoundingClientRect: () => ({ bottom: 400 }) })
  document.getSelection = () => ({ rangeCount: 1, getRangeAt: () => ({ getBoundingClientRect: () => rect }) })
  fixture.finder.start(); fixture.finder.setQuery('目标')
  return scrolled
}

test('低高度窗口的查找命中完整留在底边16px以内，不只避开面板', () => {
  const offsets = positionedFind({ top: 440, bottom: 480 })
  assert.deepEqual(offsets, [16])
  assert.equal(480 - offsets[0], 464)
  assert.ok(440 - offsets[0] >= 408)
})

test('查找命中已在面板与底边之间时不移动，遮在面板下时向下露出', () => {
  assert.deepEqual(positionedFind({ top: 410, bottom: 438 }), [])
  assert.deepEqual(positionedFind({ top: 380, bottom: 420 }), [-28])
})

test('多行命中高于可用空间时优先露出开头，不在上下边界间反复移动', () => {
  assert.deepEqual(positionedFind({ top: 390, bottom: 510 }), [-18])
  assert.deepEqual(positionedFind({ top: 408, bottom: 528 }), [])
  assert.deepEqual(positionedFind({ top: 910, bottom: 1030 }), [502])
})
