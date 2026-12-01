import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Space, Typography } from 'antd'
import { focusDialogControl, useDialogEscapeFallback } from './dialogFocus'
import { readDocumentHeadings, sectionFingerprint, uniqueSectionHeadings } from '../editor/documentHeadings'

export default function ShareModal({ open, docId, isOwner, editorHostRef, onManage, onClose, managementError = '' }) {
  const readLabels = useCallback(() => globalThis.crypto?.subtle
    ? uniqueSectionHeadings(readDocumentHeadings(editorHostRef.current?.querySelector('.ql-editor')))
      .map(({ label }) => label.normalize('NFC'))
    : [], [editorHostRef])
  const [copyState, setCopyState] = useState('idle')
  const [labels, setLabels] = useState(readLabels)
  const [section, setSection] = useState({ label: '', fingerprint: '', error: false })
  const attempt = useRef(0)
  const scopeSelect = useRef(null)
  const linkInput = useRef(null)
  const copyButton = useRef(null)
  const documentLink = new URL('/docs/' + docId, window.location.origin).href
  const sectionChanged = Boolean(section.label && !labels.includes(section.label))
  const link = !section.label ? documentLink
    : !sectionChanged && section.fingerprint ? `${documentLink}#section=${section.fingerprint}` : ''
  const preparing = Boolean(section.label && !sectionChanged && !section.fingerprint && !section.error)
  useDialogEscapeFallback(onClose, () => open)

  useLayoutEffect(() => {
    const host = editorHostRef.current
    if (!open || !host || !globalThis.crypto?.subtle) return undefined
    let frame = 0
    const refresh = () => {
      frame = 0
      const next = readLabels()
      setLabels(previous => previous.length === next.length &&
        previous.every((label, index) => label === next[index]) ? previous : next)
    }
    refresh()
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(refresh)
    })
    observer.observe(host, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [editorHostRef, open, readLabels])

  useLayoutEffect(() => {
    if (!open || !sectionChanged) return
    const active = document.activeElement
    if (active === copyButton.current || active === linkInput.current?.input || active === document.body) {
      scopeSelect.current?.focus({ preventScroll: true })
    }
  }, [open, sectionChanged])

  async function chooseSection(label) {
    const current = ++attempt.current
    setCopyState('idle')
    setSection({ label, fingerprint: '', error: false })
    if (!label) return
    try {
      const fingerprint = await sectionFingerprint(label)
      if (!readLabels().includes(label)) throw new Error('Section changed')
      if (attempt.current === current) setSection({ label, fingerprint, error: false })
    } catch {
      if (attempt.current === current) setSection({ label, fingerprint: '', error: true })
    }
  }

  function sectionStillAvailable() {
    if (!section.label) return true
    const currentLabels = readLabels()
    if (currentLabels.includes(section.label)) return true
    setLabels(currentLabels)
    return false
  }

  async function copy() {
    if (!link || copyState === 'copying' || !sectionStillAvailable()) return
    const current = attempt.current
    setCopyState('copying')
    try {
      await navigator.clipboard.writeText(link)
      if (attempt.current === current) setCopyState('copied')
    } catch {
      if (attempt.current === current) {
        setCopyState('failed')
        if (document.activeElement === copyButton.current) linkInput.current?.focus({ cursor: 'all' })
      }
    }
  }
  return <Modal className="document-share-modal" open={open} title="分享文档链接" transitionName="" maskTransitionName=""
    focusTriggerAfterClose={false}
    afterOpenChange={visible => {
      if (visible) focusDialogControl(sectionChanged ? scopeSelect.current : copyButton.current)
    }}
    onCancel={onClose} footer={<Button onClick={onClose}>关闭</Button>}>
    <Typography.Paragraph>接收者需登录，并获得这篇文档的查看或编辑权限。</Typography.Paragraph>
    {(labels.length > 0 || section.label) && <label className="document-share-scope">
      <span>分享范围</span>
      <select ref={scopeSelect} aria-label="分享范围" aria-describedby={section.label ? 'document-share-scope-note' : undefined}
        value={section.label} disabled={copyState === 'copying' && !sectionChanged} onChange={event => chooseSection(event.target.value)}>
        <option value="">整篇文档</option>
        {sectionChanged && <option value={section.label} disabled>{section.label}（已变更）</option>}
        {labels.map(label => <option key={label} value={label}>{label}</option>)}
      </select>
      {section.label && !sectionChanged && <small id="document-share-scope-note">标题改名后，请重新分享这一章节。</small>}
    </label>}
    {sectionChanged
      ? <Alert id="document-share-scope-note" type="warning" showIcon
        message="所选章节已变更，请重新选择章节或分享整篇文档。" />
      : <Input ref={linkInput} aria-label="文档分享链接" readOnly value={link}
        placeholder={preparing ? '正在准备章节链接…' : undefined} onFocus={event => event.target.select()}
        onCopy={event => { if (!sectionStillAvailable()) event.preventDefault() }} />}
    {section.error && !sectionChanged && <Alert type="warning" showIcon message="章节链接未能生成，请重新选择章节或分享整篇文档。" />}
    <Space wrap style={{ marginTop: 16 }}>
      <Button ref={copyButton} type="primary" disabled={!link} loading={copyState === 'copying'} onClick={copy}>复制链接</Button>
      {isOwner && <Button onClick={onManage}>设置协作者权限</Button>}
    </Space>
    <div role="status">
      {link && copyState === 'copied' && <Alert role="presentation" type="success" showIcon message="已复制链接" />}
      {link && copyState === 'failed' && <Alert role="presentation" type="info" showIcon message="无法自动复制。可从上方链接框手动复制。" />}
    </div>
    {managementError && <Alert type="warning" showIcon message={managementError} />}
  </Modal>
}
