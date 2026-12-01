import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Typography } from 'antd'
import { usePageRequest } from '../auth/PageSessionContext'
import { loadPrivateImages, privateImagePath } from '../editor/privateImages'

function DocumentImagePreview({ image, ordinal }) {
  const request = usePageRequest()
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState('loading')
  const preview = useRef(null)
  const statusText = useRef(null)
  const retryButton = useRef(null)
  const managed = privateImagePath(image.src)

  useLayoutEffect(() => {
    if (managed) return loadPrivateImages(preview.current, request)
    return undefined
  }, [attempt, managed, request])

  function retry() {
    if (status !== 'failed') return
    setStatus('loading')
    setAttempt(value => value + 1)
  }

  function loaded() {
    if (retryButton.current === document.activeElement) statusText.current?.focus({ preventScroll: true })
    setStatus('ready')
  }

  const loading = status === 'loading'
  const ready = status === 'ready'
  return <div className="document-image-preview" ref={preview}>
    <img key={attempt} hidden={!ready} src={managed ? undefined : image.src}
      data-copage-image={managed ? image.src : undefined} data-copage-image-pending={managed ? '' : undefined}
      alt={image.alt || `图片 ${ordinal}（尚未填写说明）`} onLoad={loaded} onError={() => setStatus('failed')} />
    {(!ready || attempt > 0) && <div className="document-image-preview-feedback">
      <span className="document-image-preview-status" role="status" tabIndex={-1} ref={statusText}>
        {loading ? '正在加载图片预览…' : ready ? '图片预览已重新加载。' : '图片预览未能加载，说明仍保留。'}
      </span>
      {!ready && (!loading || attempt > 0) && <Button ref={retryButton} aria-disabled={loading} onClick={retry}>重试预览</Button>}
    </div>}
  </div>
}

export default function DocumentImagesModal({ state, permission, onSave, onClose }) {
  const { images, canEdit } = state
  const [selectedId, setSelectedId] = useState(null)
  const [drafts, setDrafts] = useState(() => new Map())
  const [reviewingDiscard, setReviewingDiscard] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const inputRef = useRef(null)
  const feedbackRef = useRef(null)
  const keepEditingRef = useRef(null)
  const wasReviewingDiscard = useRef(false)
  const firstImageId = images[0]?.id
  useEffect(() => { if (selectedId === null && firstImageId) setSelectedId(firstImageId) }, [selectedId, firstImageId])
  const image = images.find(item => item.id === selectedId)
  const ordinal = image ? images.indexOf(image) + 1 : 0
  const draft = drafts.get(selectedId)
  const description = draft?.description ?? image?.alt ?? ''
  const expectedAlt = draft?.expectedAlt ?? image?.alt
  const conflict = Boolean(image && draft && image.alt !== expectedAlt)
  const disabled = permission !== 2 || !image || !canEdit || conflict
  const missing = selectedId !== null && !image
  const liveIds = new Set(images.map(item => item.id))
  const removedDraftIds = [...drafts.keys()].filter(id => !liveIds.has(id))

  function selectImage(id) {
    setSelectedId(id)
    setError(''); setNotice('')
  }

  function updateDraft(nextDraft) {
    setDrafts(current => {
      if (!nextDraft && !current.has(selectedId)) return current
      const next = new Map(current)
      if (nextDraft) next.set(selectedId, nextDraft)
      else next.delete(selectedId)
      return next
    })
  }

  function editDescription(value) {
    updateDraft(value === image?.alt ? null : { description: value, expectedAlt })
    setError(''); setNotice('')
  }

  function requestClose() {
    if (reviewingDiscard) setReviewingDiscard(false)
    else if (drafts.size) setReviewingDiscard(true)
    else onClose()
  }

  useLayoutEffect(() => {
    if (reviewingDiscard) keepEditingRef.current?.focus({ preventScroll: true })
    else if (wasReviewingDiscard.current) inputRef.current?.focus()
    wasReviewingDiscard.current = reviewingDiscard
  }, [reviewingDiscard])
  function revealFocusedInput() {
    const input = inputRef.current?.input, feedback = feedbackRef.current
    if (!input || !feedback || input.ownerDocument.activeElement !== input) return
    const body = feedback.closest('.ant-modal-body')
    const field = input.closest('.ant-input-affix-wrapper') ?? input
    const overlap = feedback.getBoundingClientRect().bottom + 8 - field.getBoundingClientRect().top
    if (body && overlap > 0) body.scrollTop = Math.max(0, body.scrollTop - overlap)
  }
  useLayoutEffect(() => {
    revealFocusedInput()
    if (!feedbackRef.current || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(revealFocusedInput)
    observer.observe(feedbackRef.current)
    return () => observer.disconnect()
  }, [conflict, error, notice, missing, reviewingDiscard])
  function save() {
    try {
      const result = onSave(selectedId, description, expectedAlt)
      if (!result) throw new Error('当前文档已关闭，请重新打开；填写的说明仍保留')
      updateDraft(null)
      setError('')
      setNotice(result.changed ? '说明已应用，请以文档的连接和保存状态确认同步结果。' : '说明没有变化，正文未修改。')
    } catch (failure) { setNotice(''); setError(failure.message); inputRef.current?.focus({ preventScroll: true }) }
  }
  return <Modal title="图片说明" open width={720} className="document-images-modal" onCancel={requestClose}
    footer={reviewingDiscard ? <>
      <Button ref={keepEditingRef} onClick={requestClose}>继续编辑</Button>
      <Button danger type="primary" onClick={onClose}>放弃并关闭</Button>
    </> : <><Button onClick={requestClose}>关闭</Button><Button type="primary" disabled={disabled} onClick={save}>保存说明</Button></>}>
    {reviewingDiscard && <section aria-labelledby="document-images-discard-title">
      <Typography.Title id="document-images-discard-title" level={4}>放弃未保存的说明？</Typography.Title>
      <Typography.Paragraph>关闭会放弃 {drafts.size} 张图片的未保存说明。</Typography.Paragraph>
    </section>}
    <div hidden={reviewingDiscard}>
      {(missing || conflict || error || notice) && <div className="document-images-feedback" ref={feedbackRef}>
        {missing && <Alert type="warning" showIcon message={draft ? '图片已被移除或替换，当前输入保留。请重新选择目标。' : '图片已被移除或替换，请重新选择目标。'} />}
        {conflict && <Alert type="warning" showIcon message="说明已更新，当前输入保留。" description="读取最新说明会替换当前输入，请先保留需要的文字。"
          action={<Button onClick={() => { updateDraft(null); setError(''); setNotice('') }}>读取最新说明</Button>} />}
        {error && <Alert type="error" showIcon message={error} />}
        {notice && <Typography.Paragraph role="status" aria-live="polite">{notice}</Typography.Paragraph>}
      </div>}
      <Typography.Paragraph type="secondary">为看不到图片的同伴补充内容说明。说明随正文共同保存，CoPage 富文本副本会保留说明；纯文本副本仅带图片地址。图片文件和访问权限不变。</Typography.Paragraph>
      {drafts.size > 0 && <p className="document-images-draft-count" role="status">未保存说明 · {drafts.size} 张</p>}
      {!images.length && !selectedId ? <Typography.Paragraph>本文暂时没有图片。可以先从正文工具栏上传图片，或粘贴带图片的内容。</Typography.Paragraph> : <>
        <label className="document-images-label" htmlFor="document-image-choice">选择本文图片（共{images.length}张）</label>
        <select id="document-image-choice" aria-label="选择本文图片" value={image || draft ? selectedId : ''}
          onChange={event => { if (event.target.value) selectImage(event.target.value) }}>
          {!image && !draft && <option value="" disabled>请选择图片</option>}
          {images.map((item, index) => <option key={item.id} value={item.id}>图片 {index + 1} · {drafts.has(item.id)
            ? '未保存说明' : item.alt.slice(0, 40) || '未填写说明'}</option>)}
          {removedDraftIds.map(id => <option key={id} value={id}>已移除图片 · {drafts.get(id).description.slice(0, 40) || '清空说明'}</option>)}
        </select>
        {image && <DocumentImagePreview key={image.id} image={image} ordinal={ordinal} />}
        <label className="document-images-label" htmlFor="document-image-description">图片内容说明</label>
        <Input id="document-image-description" ref={inputRef} aria-label="图片内容说明" maxLength={512} showCount
          value={description} onChange={event => editDescription(event.target.value)}
          onFocus={() => queueMicrotask(revealFocusedInput)}
          readOnly={permission !== 2 || (!image && !draft)} aria-describedby="document-image-help" />
        <Typography.Paragraph id="document-image-help" type="secondary">用一段简短文字描述图片传达的信息，最多512个字符。留空表示未填写说明。</Typography.Paragraph>
      </>}
      {permission === 1 ? <Typography.Paragraph>当前为只读，可以查看说明；修改需要文档编辑权限。</Typography.Paragraph>
        : !canEdit && <Typography.Paragraph>保存说明前请等待连接、同步、输入和当前修改保存完成。</Typography.Paragraph>}
    </div>
  </Modal>
}
