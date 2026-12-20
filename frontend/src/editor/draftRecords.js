import CollabClient from '../ws/CollabClient.js'

export function draftSaveTime(value, now = Date.now()) {
  return Number.isSafeInteger(value) && value > 0 && Number.isFinite(now) && value <= now
    && Number.isFinite(new Date(value).getTime()) ? value : null
}

export function recoveryCandidates(drafts, preferredKey, selection) {
  if (selection) {
    return drafts.filter(({ key, draft }) => selection.readable && key === selection.key
      && draftSaveTime(draft.savedAt) === selection.savedAt)
  }
  return drafts.sort((a, b) => Number(b.key === preferredKey) - Number(a.key === preferredKey)
    || (b.draft.savedAt ?? 0) - (a.draft.savedAt ?? 0))
}

function checkOperationStructure(delta) {
  for (const op of delta.ops) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw new Error('草稿操作结构无效')
    const actions = ['insert', 'retain', 'delete'].filter(key => Object.hasOwn(op, key))
    if (actions.length !== 1 || Object.keys(op).some(key => ![...actions, 'attributes'].includes(key))) {
      throw new Error('草稿操作结构无效')
    }
    if (actions[0] === 'insert') {
      const value = op.insert
      if (!(typeof value === 'string' && value.length > 0) &&
          !(value && typeof value === 'object' && Object.keys(value).length === 1 && typeof value.image === 'string')) {
        throw new Error('草稿插入内容无法识别')
      }
    } else if (!Number.isSafeInteger(op[actions[0]]) || op[actions[0]] <= 0) {
      throw new Error('草稿操作长度无效')
    }
    if (Object.hasOwn(op, 'attributes') && (!op.attributes || typeof op.attributes !== 'object' ||
        Array.isArray(op.attributes) || actions[0] === 'delete')) throw new Error('草稿格式结构无效')
  }
}

/** 独立验证一个原槽位；不接管当前编辑器，不写入或开始连接。 */
export function validateDraftRecord({ key, raw, prefix, docId, Delta }) {
  const draft = JSON.parse(raw)
  const validator = new CollabClient({ docId, Delta })
  const content = validator.restoreDraft(draft)
  for (const delta of [draft.content, draft.pending?.original, draft.pending?.delta, draft.buffer].filter(Boolean)) {
    checkOperationStructure(delta)
  }
  // diff 要求完整正文仅含 insert；不能把损坏的操作流传给 Quill。
  content.diff(new Delta().insert('\n'))
  if (typeof content.ops.at(-1)?.insert !== 'string' || !content.ops.at(-1).insert.endsWith('\n')) {
    throw new Error('草稿正文结构无效')
  }
  if (key !== prefix + draft.clientId) throw new Error('草稿标识与存储槽位不匹配')
  return draft
}

export function readDraftRecords({ storage, prefix, docId, Delta }) {
  const drafts = []
  const unreadable = []
  if (!prefix) return { drafts, unreadable }
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (!key?.startsWith(prefix)) continue
    const raw = storage.getItem(key)
    if (raw === null) continue
    try {
      const draft = validateDraftRecord({ key, raw, prefix, docId, Delta })
      drafts.push({ key, draft })
    } catch {
      unreadable.push({ key, raw })
    }
  }
  return { drafts, unreadable }
}

export function draftRecordsJson(docId, records) {
  return JSON.stringify({ format: 'copage-draft-records', version: 1, docId,
    records: records.map(({ key, raw }) => ({ key, raw })) }, null, 2)
}
