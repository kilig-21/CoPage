import { useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Space, Typography } from 'antd'
import { focusDialogControl, useDialogEscapeFallback } from './dialogFocus'
import { sectionFingerprint, uniqueSectionHeadings } from '../editor/documentHeadings'

export default function ShareModal({ open, docId, isOwner, getHeadings, onManage, onClose, managementError = '' }) {
  const [copyState, setCopyState] = useState('idle')
  const [headings] = useState(() => globalThis.crypto?.subtle ? uniqueSectionHeadings(getHeadings()) : [])
  const [section, setSection] = useState({ label: '', fingerprint: '', error: false })
  const attempt = useRef(0)
  const linkInput = useRef(null)
  const copyButton = useRef(null)
  const documentLink = new URL('/docs/' + docId, window.location.origin).href
  const link = !section.label ? documentLink : section.fingerprint ? `${documentLink}#section=${section.fingerprint}` : ''
  const preparing = Boolean(section.label && !section.fingerprint && !section.error)
  useDialogEscapeFallback(onClose, () => open)

  async function chooseSection(label) {
    const current = ++attempt.current
    setCopyState('idle')
    setSection({ label, fingerprint: '', error: false })
    if (!label) return
    try {
      const fingerprint = await sectionFingerprint(label)
      if (!uniqueSectionHeadings(getHeadings()).some(heading => heading.label === label)) throw new Error('Section changed')
      if (attempt.current === current) setSection({ label, fingerprint, error: false })
    } catch {
      if (attempt.current === current) setSection({ label, fingerprint: '', error: true })
    }
  }

  async function copy() {
    if (!link || copyState === 'copying') return
    const current = attempt.current
    setCopyState('copying')
    try {
      await navigator.clipboard.writeText(link)
      if (attempt.current === current) setCopyState('copied')
    } catch {
      if (attempt.current === current) {
        setCopyState('failed')
        linkInput.current?.focus({ cursor: 'all' })
      }
    }
  }
  return <Modal className="document-share-modal" open={open} title="分享文档链接" transitionName="" maskTransitionName=""
    focusTriggerAfterClose={false}
    afterOpenChange={open => { if (open) focusDialogControl(copyButton.current) }}
    onCancel={onClose} footer={<Button onClick={onClose}>关闭</Button>}>
    <Typography.Paragraph>接收者需登录，并获得这篇文档的查看或编辑权限。</Typography.Paragraph>
    {headings.length > 0 && <label className="document-share-scope">
      <span>分享范围</span>
      <select aria-label="分享范围" aria-describedby={section.label ? 'document-share-scope-note' : undefined}
        value={section.label} disabled={copyState === 'copying'} onChange={event => chooseSection(event.target.value)}>
        <option value="">整篇文档</option>
        {headings.map(({ label }) => <option key={label} value={label}>{label}</option>)}
      </select>
      {section.label && <small id="document-share-scope-note">标题改名后，请重新分享这一章节。</small>}
    </label>}
    <Input ref={linkInput} aria-label="文档分享链接" readOnly value={link}
      placeholder={preparing ? '正在准备章节链接…' : undefined} onFocus={event => event.target.select()} />
    {section.error && <Alert type="warning" showIcon message="章节链接未能生成，请重新选择章节或分享整篇文档。" />}
    <Space wrap style={{ marginTop: 16 }}>
      <Button ref={copyButton} type="primary" disabled={!link} loading={copyState === 'copying'} onClick={copy}>复制链接</Button>
      {isOwner && <Button onClick={onManage}>设置协作者权限</Button>}
    </Space>
    <div role="status">{copyState === 'copied' && <Alert role="presentation" type="success" showIcon message="已复制链接" />}</div>
    {copyState === 'failed' && <Alert type="info" showIcon message="无法自动复制。链接已选中，可手动复制。" />}
    {managementError && <Alert type="warning" showIcon message={managementError} />}
  </Modal>
}
