import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Modal } from 'antd'
import { focusDialogControl, useDialogEscapeFallback } from './dialogFocus'

const HEADING_SELECTOR = 'h1,h2,h3,h4,h5,h6'

function readHeadings(editor, identity) {
  return Array.from(editor?.querySelectorAll(HEADING_SELECTOR) ?? [], element => {
    const label = element.textContent.trim() || '未命名章节'
    if (!identity.nodes.has(element)) identity.nodes.set(element, ++identity.nextId)
    return { element, label, level: Number(element.tagName.slice(1)), id: identity.nodes.get(element) }
  })
}

export default function DocumentOutline({ editorHostRef, editable, triggerRef, onSelect, onClose }) {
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
      setEntries(previous => previous.length === next.length &&
        previous.every((entry, index) => entry.id === next[index].id && entry.label === next[index].label) ? previous : next)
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
  const placeFocus = () => focusDialogControl(firstButton.current ?? closeButton.current)

  return <Modal title="文档目录" className="document-outline" width={480} open closable={false}
    transitionName="" maskTransitionName="" focusTriggerAfterClose={false}
    onCancel={onClose} afterOpenChange={open => { if (open) placeFocus() }}
    footer={<Button ref={closeButton} onClick={onClose}>关闭目录</Button>}>
    {entries.length ? <nav aria-label="正文章节">
      <ol className="document-outline-list" ref={listRef}>
        {entries.map(({ element, id, label, level }, index) => <li key={id}>
          <button ref={index === 0 ? firstButton : undefined} type="button" className="document-outline-entry"
            style={{ '--outline-depth': Math.min(level - shallowest, 3) }}
            data-outline-id={id} aria-description={`${level} 级标题`}
            onClick={() => onSelect(element)}>{label}</button>
        </li>)}
      </ol>
    </nav> : <p className="document-outline-empty">{editable
      ? '正文还没有章节标题。使用格式工具中的标题样式后，章节会显示在这里。'
      : '正文还没有章节标题。'}</p>}
  </Modal>
}
