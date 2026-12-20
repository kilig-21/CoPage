import assert from 'node:assert/strict'
import test from 'node:test'
import Delta from 'quill-delta'
import CollabClient from '../ws/CollabClient.js'
import { readDraftRecords, draftRecordsJson, recoveryCandidates, validateDraftRecord } from './draftRecords.js'

const prefix = 'copage-draft:v1:testA:217:'
function storage(entries) {
  const keys = Object.keys(entries)
  return { length: keys.length, key: index => keys[index], getItem: key => entries[key] ?? null,
    setItem: () => assert.fail('读取不能写入草稿'), removeItem: () => assert.fail('读取不能删除草稿') }
}
function actualDraft() {
  const client = new CollabClient({ docId: 217, clientId: 'old-tab', Delta })
  client.submit(new Delta().insert('未确认正文', { bold: true }))
  return client.exportDraft(new Delta().insert('未确认正文', { bold: true }).insert('\n'))
}

test('实际客户端导出的草稿保持可恢复，读取只限当前账号文档且不写入', () => {
  const draft = actualDraft()
  const entries = { [prefix + 'old-tab']: JSON.stringify(draft),
    'copage-draft:v1:testB:217:other': '不读取其他账号', 'copage-draft:v1:testA:26:protected': '不读取其他文档' }
  const source = storage(entries)
  const reads = []
  source.getItem = key => { reads.push(key); return entries[key] }
  const result = readDraftRecords({ storage: source, prefix, docId: 217, Delta })
  assert.deepEqual(result.drafts, [{ key: prefix + 'old-tab', draft: JSON.parse(JSON.stringify(draft)) }])
  assert.deepEqual(result.unreadable, [])
  assert.deepEqual(reads, [prefix + 'old-tab'])
})

test('损坏、未来版本、文档/槽位不匹配与缺失操作标识保留原字符串，不阻塞正常草稿', () => {
  const draft = actualDraft()
  const entries = {
    [prefix + 'truncated']: JSON.stringify(draft).slice(0, -1),
    [prefix + 'future']: JSON.stringify({ ...draft, version: 2 }),
    [prefix + 'wrong-doc']: JSON.stringify({ ...draft, docId: 26 }),
    [prefix + 'bad-op']: JSON.stringify({ ...draft, pending: { ...draft.pending, opId: '' } }),
    [prefix + 'alias']: JSON.stringify(draft),
    [prefix + 'null-op']: JSON.stringify({ ...draft, clientId: 'null-op', content: { ops: [null] } }),
    [prefix + 'not-document']: JSON.stringify({ ...draft, clientId: 'not-document', content: { ops: [{ retain: 1 }] } }),
    [prefix + 'old-tab']: JSON.stringify(draft),
  }
  const result = readDraftRecords({ storage: storage(entries), prefix, docId: 217, Delta })
  assert.equal(result.drafts.length, 1)
  assert.equal(result.unreadable.length, 7)
  for (const record of result.unreadable) assert.equal(record.raw, entries[record.key])
})

test('原始记录副本逐字保留无法解析的中文、换行和特殊字符，格式区别于文档副本', () => {
  const records = [{ key: prefix + 'old-tab', raw: '{未完成：中文\n"<script>"\\' }]
  const file = JSON.parse(draftRecordsJson(217, records))
  assert.equal(file.format, 'copage-draft-records')
  assert.equal(file.docId, 217)
  assert.deepEqual(file.records, records)
})

test('单槽位校验可复用且保持旧读取对缺失保存时间的兼容', () => {
  const draft = actualDraft()
  delete draft.savedAt
  const key = prefix + draft.clientId, raw = JSON.stringify(draft)
  assert.deepEqual(validateDraftRecord({ key, raw, prefix, docId: 217, Delta }), JSON.parse(raw))
  const result = readDraftRecords({ storage: storage({ [key]: raw }), prefix, docId: 217, Delta })
  assert.equal(result.drafts.length, 1)
  assert.equal(result.unreadable.length, 0)
  assert.throws(() => validateDraftRecord({ key: prefix + 'other', raw, prefix, docId: 217, Delta }))
})

const savedAt = 1_700_000_000_000
const candidate = (slot, time) => ({ key: prefix + slot, draft: { savedAt: time } })

test('普通打开文档时优先当前标签槽位，其余可恢复草稿按保存时间倒序', () => {
  const current = candidate('current-tab', savedAt - 1000)
  const older = candidate('older-tab', savedAt)
  const newer = candidate('newer-tab', savedAt + 1000)
  const legacy = candidate('legacy-tab')
  assert.deepEqual(recoveryCandidates([older, legacy, current, newer], current.key), [current, newer, older, legacy])
  assert.deepEqual(recoveryCandidates([older, legacy, current, newer], prefix + 'absent'), [newer, older, current, legacy])
})

test('从清单打开时只恢复所选槽位，同时间和当前标签里的其他草稿不参与', () => {
  const selected = candidate('selected-tab', savedAt)
  const sameTime = candidate('another-tab', savedAt)
  const current = candidate('current-tab', savedAt + 1000)
  const selection = { key: selected.key, savedAt, readable: true }
  assert.deepEqual(recoveryCandidates([sameTime, current, selected], current.key, selection), [selected])
})

test('所选草稿消失、改变或无法识别时不回退到其他草稿', () => {
  const selected = candidate('selected-tab', savedAt)
  const current = candidate('current-tab', savedAt + 1000)
  const selection = { key: selected.key, savedAt, readable: true }
  assert.deepEqual(recoveryCandidates([current], current.key, selection), [])
  assert.deepEqual(recoveryCandidates([current, candidate('selected-tab', savedAt + 1)], current.key, selection), [])
  assert.deepEqual(recoveryCandidates([current, selected], current.key, { ...selection, readable: false }), [])
})

test('旧草稿缺少可信保存时间时按清单的未知时间匹配原槽位', () => {
  const current = candidate('current-tab', savedAt)
  const selection = { key: prefix + 'legacy-tab', savedAt: null, readable: true }
  for (const time of [undefined, null, '昨天', 0, Date.now() + 60_000]) {
    const legacy = candidate('legacy-tab', time)
    assert.deepEqual(recoveryCandidates([current, legacy], current.key, selection), [legacy])
  }
  assert.deepEqual(recoveryCandidates([current, candidate('legacy-tab', savedAt)], current.key, selection), [])
})
