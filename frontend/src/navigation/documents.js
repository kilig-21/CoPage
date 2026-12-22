const sources = {
  '/docs': '返回文档列表',
  '/home': '返回工作台',
  '/search': '返回搜索结果',
  '/projects': '返回项目',
  '/templates': '返回模板中心',
  '/trash': '返回回收站',
}

// 返回来源只用于站内导航，不能指向外部地址、另一篇编辑器或登录页面。
function sourcePath(path) {
  if (typeof path !== 'string' || path.length > 4096 || /[\u0000-\u001f\u007f\\]/.test(path)) return null
  const route = path.split(/[?#]/, 1)[0]
  return Object.hasOwn(sources, route) ? { path, label: route === '/templates' &&
    new URLSearchParams(path.split('?')[1]?.split('#')[0]).get('source') === 'personal'
    ? '返回我的模板' : sources[route] } : null
}

function searchPassageQuery(path) {
  const [routeAndQuery] = path.split('#', 1)
  const marker = routeAndQuery.indexOf('?')
  if (marker < 0 || routeAndQuery.slice(0, marker) !== '/search') return ''
  const values = new URLSearchParams(routeAndQuery.slice(marker + 1)).getAll('q')
  const query = values.length === 1 ? values[0].trim() : ''
  return query.length <= 100 && !query.includes('\0') && !query.includes('\n') && !query.includes('\r') ? query : ''
}

export function documentHref(docId, from, { locatePassage = false } = {}) {
  const source = sourcePath(from)
  if (locatePassage && (!source || !searchPassageQuery(source.path))) return null
  if (!source) return '/docs/' + docId
  const params = new URLSearchParams({ returnTo: source.path })
  if (locatePassage) params.set('find', '1')
  return '/docs/' + docId + '?' + params.toString()
}

function requestedDocumentSource(search) {
  const values = new URLSearchParams(search).getAll('returnTo')
  return values.length === 1 ? sourcePath(values[0]) : null
}

export function documentReturn(search) {
  return requestedDocumentSource(search) || { path: '/docs', label: sources['/docs'] }
}

export function openPersonalTemplates(navigate, name, savedTemplateId) {
  const path = '/templates?' + new URLSearchParams({ source: 'personal', keyword: name })
  // 未收到确认时只能按名称核对，不能把列表第一项当作本次保存。
  const state = Number.isSafeInteger(savedTemplateId) && savedTemplateId > 0 ? { savedTemplateId } : undefined
  navigate(path, { state })
}

// 副本只沿用列表的筛选草稿，不继承原文档的续读位置、项目关联或写作焦点。
export function createdDocumentState(documentId, from, draft) {
  const route = from.split(/[?#]/, 1)[0]
  if (route !== '/docs' && route !== '/home') return
  if (!Number.isSafeInteger(documentId) || documentId <= 0) return
  const state = { createdDocumentId: documentId }
  if (route === '/docs' && typeof draft === 'string' && draft.length <= 200) state.documentTitleFilterDraft = draft
  return state
}

// 小组筛选只跟随同一组的站内导航，不写入可分享的项目或文档地址。
export function groupDirectoryState(state, groupId) {
  const directory = state?.groupDirectory
  if (!Number.isSafeInteger(groupId) || groupId <= 0 || directory?.groupId !== groupId) return
  const { keyword, page } = directory
  if (typeof keyword !== 'string' || keyword.length > 200 || !Number.isSafeInteger(page) || page < 1 || page > 1000000) return
  return { groupDirectory: { groupId, keyword, page } }
}

export function documentReturnState(documentId, passage, returnPath, openedState) {
  const state = { returnDocumentId: documentId, returnDocumentPassage: passage }
  const route = returnPath.split(/[?#]/, 1)[0]
  if ((route === '/home' || route === '/docs') && Number.isSafeInteger(documentId) && documentId > 0) {
    if (openedState?.createdDocumentId === documentId) state.createdDocumentId = documentId
    else if (openedState?.resumeDocumentReading === documentId) state.listedDocumentId = documentId
  }
  if (route === '/projects') {
    const params = new URLSearchParams(returnPath.split('#')[0].slice(route.length))
    const groupId = Number(params.get('groupId'))
    const draft = openedState?.projectDocumentFilterDraft
    if (draft?.projectId === Number(params.get('project')) && Number.isSafeInteger(draft.projectId) && draft.projectId > 0 &&
      typeof draft.value === 'string' && draft.value.length <= 200) {
      state.projectDocumentFilterDraft = { projectId: draft.projectId, value: draft.value }
    }
    const projectId = Number(params.get('project'))
    if (Number.isSafeInteger(documentId) && documentId > 0 && Number.isSafeInteger(projectId) && projectId > 0) {
      for (const field of ['createdProjectDocument', 'addedProjectDocument', 'listedProjectDocument']) {
        const entry = openedState?.[field]
        if (entry?.documentId === documentId && entry.projectId === projectId) state[field] = { documentId, projectId }
      }
    }
    return { ...state, ...groupDirectoryState(openedState, groupId) }
  }
  if (route === '/docs') {
    const draft = openedState?.documentTitleFilterDraft
    if (typeof draft === 'string' && draft.length <= 200) state.documentTitleFilterDraft = draft
    return state
  }
  if (route !== '/search') return state
  const expanded = openedState?.expandedSearchExcerptIds
  if (Array.isArray(expanded)) {
    const ids = expanded.slice(0, 10).filter(id => Number.isSafeInteger(id) && id > 0)
    if (ids.length) state.expandedSearchExcerptIds = ids
  }
  const draft = openedState?.searchInputDraft
  if (typeof draft === 'string' && draft.length <= 100) state.searchInputDraft = draft
  return state
}

export function documentHistoryReturn(previous, current) {
  const id = Number(/^\/docs\/([1-9]\d*)$/.exec(previous?.pathname)?.[1])
  if (!Number.isSafeInteger(id)) return null
  const source = requestedDocumentSource(previous.search)
  if (!source || source.path !== current.pathname + current.search + current.hash) return null
  return documentReturnState(id, Boolean(documentPassageQuery(previous.search)), source.path, previous.state)
}

export function documentPassageQuery(search) {
  const flag = new URLSearchParams(search).getAll('find')
  return flag.length === 1 && flag[0] === '1' ? searchPassageQuery(documentReturn(search).path) : ''
}
