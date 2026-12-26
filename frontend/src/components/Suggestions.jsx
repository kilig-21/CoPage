import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './suggestions.css'

export default function Suggestions({ docId, request, quillRef, owner, saved }) {
  const base = '/doc/' + docId + '/suggestions'
  const [rows, setRows] = useState([])
  const [selection, select] = useState(null)
  const [draft, edit] = useState(null)
  const [open, show] = useState(false)
  const [located, setLocated] = useState(null)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [revision, setRevision] = useState()
  const [point, position] = useState(null)
  const serial = useRef(0)
  const refresh = useCallback(async () => {
    const n = ++serial.current
    try {
      const result = await request.get(base)
      if (n === serial.current && result.code === 0) setRows(result.data)
      if (result.code !== 0) throw Error()
    } catch {
      if (n === serial.current) warn('建议同步失败，请刷新核对权限')
    }
  }, [base, request])

  useEffect(() => {
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 3000)
    return () => clearInterval(timer)
  }, [refresh])

  const pending = rows.filter(row => row.decision === 'pending')
  const current = pending.filter(row => row.mappedRevision === revision && row.mappedStart != null)
  const anchor = current[0]
  const refreshing = pending.some(row => row.mappedRevision !== revision)
  useEffect(() => {
    if (refreshing && revision != null) refresh()
  }, [refreshing, revision, refresh])
  useEffect(() => {
    const q = quillRef.current
    if (!q) return
    function update() {
      const rev = saved()
      setRevision(rev)
      const range = q.getSelection()
      const original = range?.length ? q.getText(range.index, range.length) : ''
      const valid = original.trim() && original.length === range.length && original.length <= 500 &&
        !original.includes('\n') && q.getContents(range.index, range.length).ops.length === 1
      select(range?.length ? { start: range.index, original, revision: rev, valid } : null)
      const start = range?.length ? range.index : anchor?.mappedRevision === rev ? anchor?.mappedStart : null
      if (start == null) return position(null)
      const rect = q.container.getBoundingClientRect()
      const bounds = q.getBounds(start)
      position(bounds ? { top: rect.top + bounds.bottom + 5,
        left: Math.min(innerWidth - 112, Math.max(10, rect.left + bounds.left)) } : null)
    }
    update()
    q.on('editor-change', update)
    const timer = setInterval(() => { if (saved() !== revision) update() }, 300)
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      q.off('editor-change', update)
      clearInterval(timer)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [anchor, quillRef, revision, saved])

  function locate(row, button) {
    const q = quillRef.current
    const { mappedStart: start, mappedRevision, proposal: { original } } = row
    if (!q || start == null || saved() !== mappedRevision ||
        q.getText(start, original.length) !== original) {
      warn('暂时无法核对位置，请等待同步后再试')
      refresh()
      return
    }
    warn('')
    setLocated(row.id)
    q.setSelection(start, original.length, 'silent')
    const bounds = q.getBounds(start, original.length)
    const panel = button.closest('aside')
    if (!bounds || !panel) return
    const article = button.closest('article')
    const header = panel.querySelector('header')
    // Only explicit navigation moves either scrollport. Polls must leave both untouched.
    article.querySelector('.sentence-copy').scrollTop = 0
    // Let even the last card align below the heading. Otherwise the previous
    // card's detached action row can appear directly above this suggestion.
    panel.style.removeProperty('--review-tail')
    const offset = article.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 6
    const targetScroll = panel.scrollTop + offset
    const missing = targetScroll - (panel.scrollHeight - panel.clientHeight)
    if (missing > 0 && panel.scrollHeight > panel.clientHeight) {
      panel.style.setProperty('--review-tail', Math.ceil(missing) + 'px')
    }
    panel.scrollTop = targetScroll
    const toolbar = document.querySelector('.editor-format-controls')?.getBoundingClientRect()
    const status = document.querySelector('.editor-status-row')?.getBoundingClientRect()
    const top = (status?.bottom ?? 0) + (toolbar?.height ?? 0) + 8
    const bottom = panel.getBoundingClientRect().top - 8
    const target = top + Math.max(0, (bottom - top - bounds.height) / 2)
    window.scrollBy({ top: q.container.getBoundingClientRect().top + bounds.top - target, behavior: 'instant' })
  }

  async function submit(path, body) {
    if (busy) return
    wait(true)
    warn('')
    try {
      const result = await request.post(base + path, body)
      if (result.code !== 0) throw Error(result.message)
      edit(null)
      show(true)
    } catch {
      warn('未确认成功，请核对最新决定、正文版本和权限后重试')
    } finally {
      await refresh()
      wait(false)
    }
  }

  function close() { show(false); edit(null); setLocated(null); warn('') }
  return createPortal(<div className="sentence-review" onKeyDown={e => { if (e.key === 'Escape') close() }}>
    {!open && !draft && <>
      {point && point.top > 95 && point.top < innerHeight - 40 &&
        <button className="sentence-marker" style={point} onMouseDown={e => e.preventDefault()}
          onClick={() => {
            if (!selection) return show(true)
            if (!selection.valid || selection.revision == null) {
              warn('请等待保存后，选中同段同格式的 1–500 字')
              return show(true)
            }
            edit({ ...selection, requestId: crypto.randomUUID(), replacement: '', reason: '' })
          }}>{selection ? '提议替换' : '查看建议'}</button>}
      {(rows.length > 0 || error) && <button className="sentence-toggle" onClick={() => show(true)}>
        {error ? '建议同步异常' : current.length ? '待审建议 · ' + current.length :
          refreshing ? '正在核对原句' : pending.length ? '已失效 · ' + pending.length : '审稿记录 · ' + rows.length}
      </button>}
    </>}
    {(open || draft) && <aside aria-label="原句审稿">
      <header><strong>{draft ? '提议替换' : '原句审稿'}</strong>
        <button disabled={busy} onClick={close}>关闭</button></header>
      {error && <p role="alert">{error}</p>}
      {draft ? <form onSubmit={e => {
        e.preventDefault()
        const { requestId, revision, start, original, replacement, reason } = draft
        submit('', { requestId, revision, start, original, replacement, reason })
      }}>
        <p>原文　{draft.original}</p>
        <input aria-label="替换文字" autoFocus maxLength={500} placeholder="替换文字" value={draft.replacement}
          onChange={e => edit({ ...draft, replacement: e.target.value })} />
        <input aria-label="理由" maxLength={500} placeholder="理由（选填）" value={draft.reason}
          onChange={e => edit({ ...draft, reason: e.target.value })} />
        {revision !== draft.revision && <p>正文未同步或已变，请重新选句</p>}
        <button className="accept" disabled={busy || revision !== draft.revision ||
          !draft.replacement.trim() || draft.replacement === draft.original}>提交建议</button>
      </form> : rows.map(row => {
        const { id, author, decision, proposal: p, before, after, mappedStart, mappedRevision } = row
        const checking = revision == null || revision !== mappedRevision
        const stale = mappedStart == null
        const active = located === id && !checking && !stale && decision === 'pending' &&
          selection?.start === mappedStart && selection.original === p.original
        return <article key={id} aria-current={active ? 'true' : undefined}>
          <div className="sentence-copy">
            <strong>{author} · {{ accepted: '所有者已采纳', rejected: '所有者已拒绝',
              pending: checking ? '正在核对原句' : stale ? '已失效，请重新选句' :
                active ? '当前原句 · 待审' : '待所有者确认' }[decision]}</strong>
            <p className="sentence-context">{before}<mark>{p.original}</mark>{after}</p>
            <p className="proposed">建议改为　<strong>{p.replacement}</strong></p>
            {p.reason && <p>理由　{p.reason}</p>}
          </div>
          {decision === 'pending' && <div className="sentence-actions">
            <button className="locate" disabled={busy || checking || stale}
              onClick={event => locate(row, event.currentTarget)}>定位原句</button>
            {owner && <>
              <button className="accept" disabled={busy || checking || stale}
                onClick={() => saved() === mappedRevision && submit('/' + id + '/accepted?expectedRevision=' + mappedRevision)}>采纳</button>
              <button disabled={busy} onClick={() => submit('/' + id + '/rejected')}>拒绝</button>
            </>}
          </div>}
        </article>
      })}
    </aside>}
  </div>, document.body)
}
