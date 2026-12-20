import assert from 'node:assert/strict'
import test from 'node:test'
import Delta from 'quill-delta'
import { linkTargets, normalizeDocumentLink, normalizePastedLinks, transformLinkSelection } from './links.js'

test('链接核对忽略纯样式和同址内的文字增减，区分移除、改址和部分改址', () => {
  const a = 'https://example.org/a', b = 'https://example.org/b'
  const targets = delta => linkTargets(delta.ops)
  const original = new Delta().insert('资料', { link: a })
  assert.equal(targets(original), a)
  assert.equal(targets(new Delta().insert('资', { link: a, bold: true }).insert('料集', { link: a })), a)
  assert.equal(targets(new Delta().insert('资料')), null)
  assert.equal(targets(new Delta().insert('资料', { link: b })), b)
  const first = new Delta().insert('校刊资料', { link: a }).insert('索引', { link: b })
  const moved = new Delta().insert('校刊', { link: a }).insert('资料索引', { link: b })
  assert.notDeepEqual(targets(first), targets(moved))
})

test('链接补齐常见域名的HTTPS，规范完整网址、中文路径及协议相对地址', () => {
  assert.equal(normalizeDocumentLink(' www.example.com/path?q=1 '), 'https://www.example.com/path?q=1')
  assert.equal(normalizeDocumentLink('//example.com/path'), 'https://example.com/path')
  assert.equal(normalizeDocumentLink('HTTPS://EXAMPLE.COM/笔记'), 'https://example.com/%E7%AC%94%E8%AE%B0')
  assert.equal(normalizeDocumentLink('localhost:5173/docs/1'), 'https://localhost:5173/docs/1')
  assert.equal(normalizeDocumentLink('example.com:8080/docs/1'), 'https://example.com:8080/docs/1')
  assert.equal(normalizeDocumentLink('http://[::1]:8080/doc'), 'http://[::1]:8080/doc')
})

test('邮箱和电话链接保留；清空链接地址可以移除格式', () => {
  assert.equal(normalizeDocumentLink('mailto:reader@example.com'), 'mailto:reader@example.com')
  assert.equal(normalizeDocumentLink('tel:+8613800000000'), 'tel:+8613800000000')
  assert.equal(normalizeDocumentLink('  '), '')
})

test('无效链接先在本地拒绝，不产生无法落库的链接格式', () => {
  for (const link of ['javascript:alert(1)', 'data:text/html,x', 'file:///tmp/a', 'sms:123', '/docs/1',
    '任意说明', 'https://name:password@example.com', 'https://bad_host.example', 'https://example..com',
    'https://example.com\n/path', 'mailto:', 'https://', 'https://example.com:99999']) {
    assert.throws(() => normalizeDocumentLink(link), /有效网址/)
  }
  assert.throws(() => normalizeDocumentLink('https://example.com/' + 'a'.repeat(2048)), /2048/)
  assert.throws(() => normalizeDocumentLink('https://example.com/' + '中'.repeat(300)), /2048/)
})

test('粘贴无效链接只移除链接属性，保留正文、图片和其他格式；有效链接规范化', () => {
  const delta = { ops: [
    { insert: '说明', attributes: { bold: true, link: 'javascript:alert(1)' } },
    { insert: '网址', attributes: { link: 'www.example.com' } },
    { insert: '路径', attributes: { link: '/relative' } },
    { insert: { image: 'https://example.com/p.png' }, attributes: { width: '64', link: 'data:text/html,x' } },
    { insert: '\n' },
  ] }
  const result = normalizePastedLinks(null, delta)
  assert.deepEqual(result.ops, [
    { insert: '说明', attributes: { bold: true } },
    { insert: '网址', attributes: { link: 'https://www.example.com/' } },
    { insert: '路径' },
    { insert: { image: 'https://example.com/p.png' }, attributes: { width: '64' } },
    { insert: '\n' },
  ])
})

test('链接选区跟随前方插入，排除恰好在两端插入的外部文字', () => {
  const range = { index: 3, length: 4 }
  assert.deepEqual(transformLinkSelection(range, new Delta().insert('前缀|')), { index: 6, length: 4 })
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(3).insert('前缀|')), { index: 6, length: 4 })
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(7).insert('后缀|')), range)
  assert.deepEqual(range, { index: 3, length: 4 })
})

test('链接选区内部输入和部分删除随实际正文变换，格式变动不移动选区', () => {
  const range = { index: 3, length: 4 }
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(5).insert('字')), { index: 3, length: 5 })
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(4).delete(2)), { index: 3, length: 2 })
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(1).delete(3)), { index: 1, length: 3 })
  assert.deepEqual(transformLinkSelection(range, new Delta().retain(7, { bold: true })), range)
})

test('链接所选文字被完全删除时选区变为零长度，保存应拒绝而不是套用到新文字', () => {
  assert.deepEqual(transformLinkSelection({ index: 3, length: 4 }, new Delta().delete(10)), { index: 0, length: 0 })
})
