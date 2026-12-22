import { useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Modal, Typography } from 'antd'
import DraftBackupDownloads from './DraftBackupDownloads'
import { useDialogEscapeFallback } from './dialogFocus'

export default function DraftRecoveryModal({ draft, editable, onRecover, onLater, onDiscard }) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const label = Number.isSafeInteger(draft.ordinal) && draft.ordinal > 0 ? `清单中的「记录 ${draft.ordinal}」` : '这份草稿'
  const discardButton = useRef(null)
  const keepButton = useRef(null)
  const feedback = useRef(null)
  const returnFocus = useRef(false)

  function keepDraft() {
    if (checking) return
    returnFocus.current = true
    setError('')
    setConfirming(false)
  }

  async function apply(action) {
    if (checking) return
    setError('')
    setChecking(true)
    try { await action() }
    catch (failure) { setError(failure.message) }
    finally { setChecking(false) }
  }

  useDialogEscapeFallback(keepDraft, () => confirming, discardButton)
  useLayoutEffect(() => {
    feedback.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [checking, error])
  useLayoutEffect(() => {
    if (confirming) keepButton.current?.focus({ preventScroll: true })
    else if (returnFocus.current) {
      discardButton.current?.focus({ preventScroll: true })
      returnFocus.current = false
    }
  }, [confirming])

  return <Modal className="editor-draft-recovery-modal" open closable={false} maskClosable={false}
    title={confirming ? '丢弃这份本地草稿？' : '发现未确认的本地编辑'}
    keyboard={confirming} onCancel={confirming ? keepDraft : undefined}
    footer={confirming ? [
      <Button key="keep" ref={keepButton} disabled={checking} onClick={keepDraft}>保留草稿</Button>,
      <Button key="confirm-discard" type="primary" danger aria-disabled={checking} onClick={() => apply(onDiscard)}>确认丢弃</Button>,
    ] : [
      <Button key="discard" ref={discardButton} danger disabled={checking} onClick={() => { setError(''); setConfirming(true) }}>丢弃本地草稿</Button>,
      <Button key="later" disabled={checking} onClick={onLater}>稍后处理</Button>,
      !draft.suggestionConflict && <Button key="recover" type="primary" disabled={!editable} aria-disabled={checking || !editable} onClick={() => apply(onRecover)}>恢复草稿并同步</Button>,
    ]}>
    {confirming && <>
      <Typography.Paragraph>{label}可能包含尚未同步的修改。丢弃后无法从此浏览器恢复。</Typography.Paragraph>
      <Typography.Paragraph type="secondary">需要副本时，可先保留草稿并返回下载。</Typography.Paragraph>
    </>}
    <div hidden={confirming}>
      <Typography.Paragraph>{label}可能包含尚未同步的修改。恢复前不会自动重发，也不会覆盖本地草稿。</Typography.Paragraph>
      {!editable && <Typography.Paragraph>当前没有编辑权限，暂时不能同步这份草稿。可以先下载副本或稍后处理，草稿会继续保留。</Typography.Paragraph>}
      {draft.suggestionConflict && <Typography.Paragraph>与已采纳建议冲突，请下载副本并手动核对，不会自动重发。</Typography.Paragraph>}
      <DraftBackupDownloads backup={draft} />
    </div>
    {(checking || error) && <div ref={feedback}>
      {checking ? <div role="status">正在核对本地草稿…</div> : <Alert type="error" showIcon message={error} />}
    </div>}
  </Modal>
}
