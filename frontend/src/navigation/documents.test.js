import test from 'node:test'
import assert from 'node:assert/strict'
import { createdDocumentState, documentHistoryReturn, documentHref, documentPassageQuery, documentReturn, openPersonalTemplates } from './documents.js'
import { safeReturnPath } from '../auth/session.js'
import { findSectionHeading, sectionFingerprint, sectionFingerprintFromHash, uniqueSectionHeadings } from '../editor/documentHeadings.js'
import { formatDocumentTime } from '../components/documentTime.js'

test('打开文档、刷新与登录返回保留来源的中文关键词、分页和锚点', () => {
  for (const from of ['/docs?scope=shared&keyword=中文%26%25&page=2#list',
    '/search?q=会议%2B计划&page=2', '/projects?scope=group&groupId=3&project=8&docKeyword=资料&docPage=2',
    '/home', '/trash?page=2', '/templates?category=planning&keyword=需求']) {
    const href = documentHref(26, from)
    assert.equal(safeReturnPath(href), href)
    assert.equal(documentReturn(href.slice(href.indexOf('?'))).path, from)
  }
})

test('查看个人模板保留完整名称，只有有效确认编号才随本次导航传递', () => {
  const name = '走访 & 整理 + 100%'
  for (const id of [42, undefined, null, 0, -1, 1.5, '42', Number.MAX_SAFE_INTEGER + 1]) {
    let target
    openPersonalTemplates((path, options) => { target = { path, state: options.state } }, name, id)
    assert.equal(target.path, '/templates?' + new URLSearchParams({ source: 'personal', keyword: name }))
    assert.deepEqual(target.state, id === 42 ? { savedTemplateId: 42 } : undefined)
  }
})

test('独立副本使用自己的编号，只向文档列表交还合法的标题筛选草稿', () => {
  const from = '/docs?scope=shared&keyword=书店&page=2#list'
  for (const draft of ['', ' 另一个词 ', '字'.repeat(200)]) {
    assert.deepEqual(createdDocumentState(28, from, draft), { createdDocumentId: 28, documentTitleFilterDraft: draft })
  }
  for (const draft of [undefined, '字'.repeat(201), { resumeDocumentReading: 12 }]) {
    assert.deepEqual(createdDocumentState(28, from, draft), { createdDocumentId: 28 })
  }
  assert.deepEqual(createdDocumentState(28, '/home', '另一个词'), { createdDocumentId: 28 })
  for (const source of ['/projects?project=12', '/search?q=书店', '/templates', '/docs/12']) {
    assert.equal(createdDocumentState(28, source, '另一个词'), undefined)
  }
  for (const id of [0, '28', Number.MAX_SAFE_INTEGER + 1]) assert.equal(createdDocumentState(id, from), undefined)
})

test('返回入口说明真实来源，私人模板与内置模板区分', () => {
  const labels = {
    '/home': '返回工作台', '/docs?scope=owned': '返回文档列表', '/search?q=资料': '返回搜索结果',
    '/projects?project=8': '返回项目', '/templates': '返回模板中心',
    '/templates?source=personal&category=learning': '返回我的模板',
    '/trash': '返回回收站',
  }
  for (const [from, label] of Object.entries(labels)) {
    const href = documentHref(26, from)
    assert.deepEqual(documentReturn(href.slice(href.indexOf('?'))), { path: from, label })
  }
})

test('定位正文沿用搜索关键词、原分页和返回位置，普通文档链接不打开查找', () => {
  const keyword = '校刊 & 交接😀'
  const source = '/search?' + new URLSearchParams({ q: keyword, page: '2' }) + '#results'
  const passage = documentHref(26, source, { locatePassage: true })
  assert.equal(safeReturnPath(passage), passage)
  assert.equal(documentReturn(passage.slice(passage.indexOf('?'))).path, source)
  assert.equal(documentPassageQuery(passage.slice(passage.indexOf('?'))), keyword)
  const normal = documentHref(26, source)
  assert.equal(documentPassageQuery(normal.slice(normal.indexOf('?'))), '')
  assert.equal(documentPassageQuery(passage.slice(passage.indexOf('?')) + '&find=1'), '')
})

test('非搜索来源或无效关键词没有正文定位入口', () => {
  for (const source of ['/docs?keyword=a', '/search?q=a&q=b', '/search?q=', '/search?q=a%00b', '/search?q=a%0Ab', '/search?q=' + 'a'.repeat(101)]) {
    assert.equal(documentHref(26, source, { locatePassage: true }), null)
    assert.equal(documentPassageQuery('?' + new URLSearchParams({ returnTo: source, find: '1' })), '')
  }
})

test('历史返回只匹配同一来源，正文定位与标题入口保持区分', () => {
  const origin = 'https://example.test'
  const destination = new URL('/search?q=校刊&page=2#results', origin)
  const source = destination.pathname + destination.search + destination.hash
  for (const locatePassage of [false, true]) {
    const opened = new URL(documentHref(26, source, { locatePassage }), origin)
    assert.deepEqual(documentHistoryReturn(opened, destination),
      { returnDocumentId: 26, returnDocumentPassage: locatePassage })
    opened.state = { expandedSearchExcerptIds: [26, 31, -1, '35'], searchInputDraft: '下周活动 ' }
    assert.deepEqual(documentHistoryReturn(opened, destination),
      { returnDocumentId: 26, returnDocumentPassage: locatePassage, expandedSearchExcerptIds: [26, 31], searchInputDraft: '下周活动 ' })
    for (const other of ['/search?q=校刊&page=1#results', '/search?q=校刊&page=2', '/docs']) {
      assert.equal(documentHistoryReturn(opened, new URL(other, origin)), null)
    }
  }
  for (const from of ['/docs/26', '/docs/26?returnTo=%2Fhome&returnTo=%2Fdocs',
    '/docs/9007199254740992?returnTo=%2Fdocs', '/home', '/docs/26?returnTo=https%3A%2F%2Fexample.test%2Fdocs']) {
    assert.equal(documentHistoryReturn(new URL(from, origin), new URL('/docs', origin)), null)
  }
  assert.equal(documentHistoryReturn(null, destination), null)
})

test('文档返回只携带同一搜索来源中的有效输入草稿，保留清空状态', () => {
  const origin = 'https://example.test'
  const search = '/search?' + new URLSearchParams({ q: '校刊' })
  for (const [source, draft, expected] of [
    [search, '', { searchInputDraft: '' }],
    [search, '字'.repeat(101), {}],
    [search, 123, {}],
    ['/home', '下周活动', {}],
  ]) {
    const opened = new URL(documentHref(26, source), origin)
    opened.state = { searchInputDraft: draft }
    assert.deepEqual(documentHistoryReturn(opened, new URL(source, origin)),
      { returnDocumentId: 26, returnDocumentPassage: false, ...expected })
  }
})

test('文档列表历史返回保留同一筛选页的标题草稿，限制草稿长度', () => {
  const origin = 'https://example.test'
  const source = '/docs?' + new URLSearchParams({ scope: 'owned', keyword: '选题会', page: '2' })
  const opened = new URL(documentHref(26, source), origin)
  const destination = new URL(source, origin)
  for (const draft of ['', '海报交接 ', '字'.repeat(200), '字'.repeat(201), 123]) {
    opened.state = { documentTitleFilterDraft: draft, searchInputDraft: '不属于文档列表' }
    const expectedDraft = typeof draft === 'string' && draft.length <= 200 ? { documentTitleFilterDraft: draft } : {}
    assert.deepEqual(documentHistoryReturn(opened, destination),
      { returnDocumentId: 26, returnDocumentPassage: false, ...expectedDraft })
    assert.equal(documentHistoryReturn(opened, new URL('/docs?scope=owned', origin)), null)
  }
})

test('回到工作台或文档列表时，只有从原行打开的文档才核对缺失项', () => {
  const origin = 'https://example.test'
  for (const source of ['/home', '/docs?scope=shared&keyword=journal&page=2', '/search?q=journal']) {
    const opened = new URL(documentHref(26, source), origin)
    for (const id of [26, 25, '26', undefined]) {
      opened.state = { resumeDocumentReading: id, title: '旧标题' }
      const listed = id === 26 && !source.startsWith('/search')
      assert.deepEqual(documentHistoryReturn(opened, new URL(source, origin)), {
        returnDocumentId: 26, returnDocumentPassage: false, ...(listed ? { listedDocumentId: 26 } : {}),
      })
    }
  }
})

test('新建文档返回只保留当前列表对应的文档编号和筛选草稿', () => {
  const origin = 'https://example.test'
  const path = '/docs?scope=shared&keyword=journal'
  const opened = new URL(documentHref(26, path), origin)
  for (const id of [26, 25, '26', undefined]) {
    opened.state = { createdDocumentId: id, title: '旧标题', documentTitleFilterDraft: '', focusNewDocument: 26 }
    assert.deepEqual(documentHistoryReturn(opened, new URL(path, origin)), {
      returnDocumentId: 26, returnDocumentPassage: false, documentTitleFilterDraft: '',
      ...(id === 26 ? { createdDocumentId: 26 } : {}),
    })
  }
})

test('工作台只接收本篇的创建标记，重开后仍与普通最近文档区分', () => {
  const origin = 'https://example.test'
  const home = new URL('/home', origin)
  const opened = new URL(documentHref(26, '/home'), origin)
  const base = { returnDocumentId: 26, returnDocumentPassage: false }
  for (const id of [26, 25, '26', undefined]) {
    opened.state = { createdDocumentId: id, focusNewDocument: 26, documentTitleFilterDraft: '草稿' }
    assert.deepEqual(documentHistoryReturn(opened, home),
      id === 26 ? { ...base, createdDocumentId: 26 } : base)
    opened.state.resumeDocumentReading = 26
    assert.deepEqual(documentHistoryReturn(opened, home),
      id === 26 ? { ...base, createdDocumentId: 26 } : { ...base, listedDocumentId: 26 })
  }
})

test('项目文档筛选草稿仅返回原项目和原页，保留空值并限制长度', () => {
  const origin = 'https://example.test'
  const source = '/projects?project=9&docKeyword=interview&docPage=2'
  const opened = new URL(documentHref(26, source), origin)
  for (const [projectId, value, keep] of [
    [9, '', true], [9, ' 校稿 ', true], [9, '字'.repeat(200), true],
    [9, '字'.repeat(201), false], [9, 123, false], [8, '换项目', false], ['9', '非法项目', false],
  ]) {
    const draft = { projectId, value }
    opened.state = { projectDocumentFilterDraft: { ...draft, extra: true } }
    assert.deepEqual(documentHistoryReturn(opened, new URL(source, origin)), {
      returnDocumentId: 26, returnDocumentPassage: false, ...(keep ? { projectDocumentFilterDraft: draft } : {}),
    })
    assert.equal(documentHistoryReturn(opened, new URL(source.replace('Page=2', 'Page=1'), origin)), null)
  }
})

test('新建、加入与列表入口仅跟随原项目与原文档的往返，不传递标题和自动写作焦点', () => {
  const origin = 'https://example.test'
  const source = '/projects?project=9&docKeyword=interview&docPage=2'
  const created = { projectId: 9, documentId: 26 }
  for (const [path, record, keep] of [
    [source, created, true], [source, { ...created, documentId: 27 }, false],
    [source, { ...created, projectId: 8 }, false], ['/docs', created, false],
  ]) {
    const opened = new URL(documentHref(26, path), origin)
    for (const field of ['createdProjectDocument', 'addedProjectDocument', 'listedProjectDocument']) {
      opened.state = { [field]: { ...record, title: '旧标题' }, focusNewDocument: 26 }
      assert.deepEqual(documentHistoryReturn(opened, new URL(path, origin)), {
        returnDocumentId: 26, returnDocumentPassage: false, ...(keep ? { [field]: created } : {}),
      })
    }
  }
})

test('项目文档往返只保留同组的合法筛选和分页', () => {
  const origin = 'https://example.test'
  const source = '/projects?scope=group&groupId=7&project=9'
  const directory = { groupId: 7, keyword: '校刊 & 采访', page: 2 }
  for (const [path, changes, keep] of [
    [source, { extra: true }, true], [source, { groupId: 8 }, false],
    [source, { keyword: '字'.repeat(201) }, false], [source, { page: 0 }, false],
    [source, { page: 1.5 }, false], ['/projects', {}, false], ['/home', {}, false],
  ]) {
    const opened = new URL(documentHref(26, path), origin)
    opened.state = { groupDirectory: { ...directory, ...changes } }
    assert.deepEqual(documentHistoryReturn(opened, new URL(path, origin)),
      { returnDocumentId: 26, returnDocumentPassage: false, ...(keep ? { groupDirectory: directory } : {}) })
  }
})

test('章节链接只解析固定长度的指纹并返回唯一标题', async () => {
  const first = { label: '会场安排' }
  const end = { label: '收尾 & [核对]😀' }
  const fingerprint = await sectionFingerprint(end.label)
  assert.match(fingerprint, /^[a-f0-9]{32}$/)
  assert.equal(sectionFingerprintFromHash('#section=' + fingerprint), fingerprint)
  assert.equal(sectionFingerprintFromHash('#section=' + fingerprint + '&more=1'), '')
  assert.equal(await findSectionHeading([first, end], fingerprint), end)
  assert.equal(await findSectionHeading([first], fingerprint), null)
  assert.equal(await findSectionHeading([first, end, { label: end.label }], fingerprint), null)
})

test('纯空标题和 Unicode 规范化后重复的标题不提供章节链接', async () => {
  const first = { label: 'Étude' }
  const duplicate = { label: 'E\u0301tude' }
  const end = { label: '收尾' }
  assert.equal(await sectionFingerprint(first.label), await sectionFingerprint(duplicate.label))
  assert.deepEqual(uniqueSectionHeadings([first, { label: '' }, duplicate, end]), [end])
})

test('文档时间省略当年年份和可见秒数，原始日历时间完整保留', () => {
  assert.deepEqual(formatDocumentTime('2026-04-03 08:09:07', 2026), {
    dateTime: '2026-04-03T08:09:07', label: '4月3日 08:09', detail: '2026年4月3日 08:09:07',
  })
  assert.deepEqual(formatDocumentTime('2024-02-29T00:01:05', 2026), {
    dateTime: '2024-02-29T00:01:05', label: '2024年2月29日 00:01', detail: '2024年2月29日 00:01:05',
  })
  for (const value of [null, '', '2026-04-31 00:00:00', '2025-02-29 12:00:00', '0000-01-01 00:00:00', '2026-01-01 24:00:00']) {
    assert.equal(formatDocumentTime(value, 2026), null)
  }
})

test('伪造的外部、协议相对、登录、编辑器、控制字符与超长来源退回文档列表', () => {
  for (const from of ['https://example.com', '//example.com', '/\\example.com', 'javascript:alert(1)',
    '/docs/27', '/login', '/projects/8', '/docs\n?keyword=a', '/docs?keyword=' + 'a'.repeat(4096),
    '/%64ocs', null, undefined]) {
    assert.equal(documentHref(26, from), '/docs/26')
    assert.deepEqual(documentReturn('?' + new URLSearchParams({ returnTo: from })),
      { path: '/docs', label: '返回文档列表' })
  }
})

test('直接分享地址及重复返回参数使用确定的安全默认入口，不二次解码地址', () => {
  const fallback = { path: '/docs', label: '返回文档列表' }
  assert.deepEqual(documentReturn(''), fallback)
  assert.deepEqual(documentReturn('?returnTo=%2Fhome&returnTo=%2Fprojects'), fallback)
  assert.deepEqual(documentReturn('?returnTo=%252Fhome'), fallback)
  assert.deepEqual(documentReturn('?returnTo=%2F%2Fexample.com'), fallback)
})

test('恢复文档打开及重登后返回回收站，完整保留200字标题查找和页码', () => {
  for (const keyword of ['周报 中文😀 %_&+?#', '中文'.repeat(100)]) {
    const from='/trash?'+new URLSearchParams({keyword,page:'12'})+'#list'
    const href=documentHref(41,from)
    assert.equal(safeReturnPath(href),href)
    const returned=documentReturn(href.slice(href.indexOf('?')))
    assert.deepEqual(returned,{path:from,label:'返回回收站'})
    const params=new URLSearchParams(returned.path.split('?')[1].split('#')[0])
    assert.equal(params.get('keyword'),keyword)
    assert.equal(params.get('page'),'12')
  }
})
