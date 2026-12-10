import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Modal } from 'antd'
import { focusDialogControl, useDialogEscapeFallback } from './dialogFocus'
import { readDocumentHeadings } from '../editor/documentHeadings'

function readHeadings(editor, identity) {
  const headings = readDocumentHeadings(editor).map(heading => {
    const displayLabel = heading.label || '未命名章节'
    return { ...heading, displayLabel, matchKey: displayLabel.normalize('NFC') }
  })
  const totals = new Map()
  for (const { matchKey } of headings) totals.set(matchKey, (totals.get(matchKey) ?? 0) + 1)
  const seen = new Map()
  const ancestors = []
  return headings.map(({ element, label, displayLabel, matchKey, level }) => {
    while (ancestors.at(-1)?.level >= level) ancestors.pop()
    let context = ''
    if (totals.get(matchKey) > 1) {
      const ordinal = (seen.get(matchKey) ?? 0) + 1
      seen.set(matchKey, ordinal)
      const parent = ancestors.at(-1)?.label
      context = parent ? `${parent} · 第 ${ordinal} 处` : `第 ${ordinal} 处`
    }
    if (label) ancestors.push({ label, level })
    if (!identity.nodes.has(element)) identity.nodes.set(element, ++identity.nextId)
    return { element, label: displayLabel, level, context, id: identity.nodes.get(element) }
  })
}

export default function DocumentOutline({ editorHostRef, editable, currentHeading, triggerRef, onSelect, onClose }) {
  const firstButton = useRef(null)
  const closeButton = useRef(null)
  const listRef = useRef(null)
  const restoreIndex = useRef(null)
  const identity = useRef({ nodes: new WeakMap(), nextId: 0 })
  const [entries, setEntries] = useState(() => readHeadings(editorHostRef.current?.querySelector('.ql-editor'), identity.current))
  useDialogEscapeFallback(onClose, undefined, triggerRef)

  useLayoutEffect(() => {
    const editor = editorHostRef.current?.querySelector('.ql-editor')
    if (!editor) return undefined
    let frame = 0
    const refresh = () => {
      frame = 0
      const next = readHeadings(editor, identity.current)
      const active = editor.ownerDocument.activeElement
      if (listRef.current?.contains(active) && !next.some(entry => entry.id === Number(active.dataset.outlineId))) {
        restoreIndex.current = Array.from(listRef.current.querySelectorAll('button')).indexOf(active)
      }
      setEntries(previous => previous.length === next.length && previous.every((entry, index) => {
        const updated = next[index]
        return entry.id === updated.id && entry.label === updated.label && entry.level === updated.level && entry.context === updated.context
      }) ? previous : next)
    }
    refresh()
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(refresh)
    })
    observer.observe(editor, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [editorHostRef])
  useLayoutEffect(() => {
    if (restoreIndex.current === null) return
    const list = listRef.current?.querySelectorAll('button')
    const replacement = list?.[Math.max(0, Math.min(restoreIndex.current, list.length - 1))]
    restoreIndex.current = null
    const target = replacement ?? closeButton.current
    target?.focus()
  }, [entries])

  const shallowest = entries.reduce((level, entry) => Math.min(level, entry.level), 6)
  function placeFocus() {
    const list = listRef.current
    const current = list?.querySelector('[aria-current="location"]')
    if (current) {
      const viewport = list.parentElement
      const available = viewport.getBoundingClientRect()
      const row = current.getBoundingClientRect()
      if (row.top < available.top || row.bottom > available.bottom) {
        const inset = Math.max(0, (viewport.clientHeight - row.height) / 2)
        viewport.scrollTop += row.top - available.top - inset
      }
    }
    focusDialogControl(current ?? firstButton.current ?? closeButton.current)
  }

  return <Modal title="文档目录" className="document-outline" width={480} open closable={false}
    transitionName="" maskTransitionName="" focusTriggerAfterClose={false}
    onCancel={onClose} afterOpenChange={open => { if (open) placeFocus() }}
    footer={<Button ref={closeButton} onClick={onClose}>关闭目录</Button>}>
    {entries.length ? <nav className="document-outline-nav" aria-label="正文章节">
      <ol className="document-outline-list" ref={listRef}>
        {entries.map(({ element, id, label, level, context }, index) => <li key={id}>
          <button ref={index === 0 ? firstButton : undefined} type="button" className="document-outline-entry"
            style={{ '--outline-depth': Math.min(level - shallowest, 3) }}
            data-outline-id={id} aria-description={`${level} 级标题`}
            aria-current={element === currentHeading ? 'location' : undefined}
            onClick={() => onSelect(element)}>
            <span className="document-outline-label"><span>{label}</span>
              {element === currentHeading && <span className="document-outline-current" aria-hidden="true">当前章节</span>}
            </span>
            {context && <span className="document-outline-context">{context}</span>}</button>
        </li>)}
      </ol>
    </nav> : <p className="document-outline-empty">{editable
      ? '正文还没有章节标题。使用格式工具中的标题样式后，章节会显示在这里。'
      : '正文还没有章节标题。'}</p>}
  </Modal>
}
