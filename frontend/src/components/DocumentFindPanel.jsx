import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DownOutlined, UpOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Modal, Space, Typography } from 'antd'
import { focusDialogControl } from './dialogFocus'

export default function DocumentFindPanel({ state, permission, focusEpoch, onQuery, onNext, onReplace, onReveal, onClose }) {
  const queryRef = useRef(null)
  const replacementRef = useRef(null)
  const replaceAllRef = useRef(null)
  const cancelReviewRef = useRef(null)
  const queryComposing = useRef(false), replacementComposing = useRef(false)
  const previousReplaceVisible = useRef(false)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [review, setReview] = useState(null)
  const replaceVisible = permission === 2 && replaceOpen
  const canReview = replaceVisible && state.count > 0 && state.canReplace
  const reviewChanged = review && (review.contentVersion !== state.contentVersion ||
    review.query !== state.query || review.caseSensitive !== state.caseSensitive)
  const deletingMatches = review?.replacement === ''
  useEffect(() => { queryRef.current?.focus({ cursor: 'all', preventScroll: true }) }, [focusEpoch])
  useLayoutEffect(() => {
    if (replaceVisible === previousReplaceVisible.current) return
    previousReplaceVisible.current = replaceVisible
    if (replaceVisible) replacementRef.current?.focus({ preventScroll: true })
    else {
      if (replacementComposing.current) {
        replacementComposing.current = false
        onQuery(state.query, state.caseSensitive, !queryComposing.current)
      }
      if (document.activeElement === document.body) queryRef.current?.focus({ preventScroll: true })
    }
    onReveal()
  }, [replaceVisible, state.query, state.caseSensitive, onQuery, onReveal])

  function openReview() {
    if (!canReview) return
    const { query, caseSensitive, count, contentVersion } = state
    setReview({ query, caseSensitive, count, contentVersion, replacement })
  }

  function closeReview(focusQuery) {
    setReview(null)
    const target = focusQuery || !canReview ? queryRef : replaceAllRef
    queueMicrotask(() => target.current?.focus({ preventScroll: true }))
  }

  function confirmReview() {
    if (!review || reviewChanged || !canReview) return
    onReplace(review.replacement, true, review)
    closeReview(true)
  }

  return <section className="document-find-panel" data-document-find-panel aria-label={permission === 2 ? '文档内查找与替换' : '文档内查找'}
    onKeyDown={event => {
      if (review) {
        if ((event.ctrlKey || event.metaKey) && ['f', 'p'].includes(event.key.toLowerCase())) {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || queryComposing.current || replacementComposing.current) return
      event.preventDefault()
      onClose()
    }}>
    <div className="document-find-main">
      <div className="document-find-query-group">
        <Input ref={queryRef} className="document-find-query" aria-label="查找本文文字" placeholder="查找本文文字"
          value={state.query} maxLength={200} aria-keyshortcuts="Enter Shift+Enter"
          onCompositionStart={event => { queryComposing.current = true; onQuery(event.currentTarget.value, state.caseSensitive, false) }}
          onCompositionEnd={event => { queryComposing.current = false; onQuery(event.currentTarget.value, state.caseSensitive, !replacementComposing.current) }}
          onChange={event => onQuery(event.target.value, state.caseSensitive,
            !queryComposing.current && !replacementComposing.current && !event.nativeEvent.isComposing)}
          onKeyDown={event => {
            if (queryComposing.current || event.isComposing || event.nativeEvent.isComposing) { event.stopPropagation(); return }
            if (event.key === 'Enter') { event.preventDefault(); onNext(event.shiftKey ? -1 : 1) }
          }} />
        <Typography.Text className="document-find-count" role="status">{state.query
          ? state.count ? (state.current ? state.current + ' / ' + state.count
            : state.matchLost ? '原文已变，请重选' : '请选择匹配 · 共 ' + state.count + ' 处')
            : '没有匹配的文字' : '输入文字后查找'}</Typography.Text>
      </div>
      <div className="document-find-controls">
        <div className="document-find-navigation">
          <Button className="document-find-step" icon={<UpOutlined aria-hidden="true" />} disabled={!state.count}
            aria-label="上一处" title="上一处（Shift+Enter）" onClick={() => onNext(-1)}><span className="document-find-step-label">上一处</span></Button>
          <Button className="document-find-step" icon={<DownOutlined aria-hidden="true" />} disabled={!state.count}
            aria-label="下一处" title="下一处（Enter）" onClick={() => onNext(1)}><span className="document-find-step-label">下一处</span></Button>
          <Button type={state.caseSensitive ? 'primary' : 'default'} aria-pressed={state.caseSensitive} aria-label="区分大小写"
            title="区分大小写" onClick={() => onQuery(state.query, !state.caseSensitive)}>Aa</Button>
        </div>
        <Space size={4} className="document-find-actions">
          {permission === 2 && <Button type="text" aria-expanded={replaceVisible} aria-controls="document-find-replacement"
            onClick={() => setReplaceOpen(open => !open)}>{replaceVisible ? '收起替换' : '替换'}</Button>}
          <Button type="text" onClick={onClose} aria-label="关闭查找">关闭</Button>
        </Space>
      </div>
    </div>
    {permission === 2 && <div id="document-find-replacement" className="document-find-replacement" hidden={!replaceVisible}>
      {replaceVisible && <>
        <div className="document-find-row">
          <Input ref={replacementRef} className="document-find-field" aria-label="替换为" placeholder="替换为，留空则删除匹配文字"
            maxLength={10000} value={replacement} onChange={event => setReplacement(event.target.value)}
            onCompositionStart={() => { replacementComposing.current = true; onQuery(state.query, state.caseSensitive, false) }}
            onCompositionEnd={event => {
              replacementComposing.current = false
              setReplacement(event.currentTarget.value)
              onQuery(state.query, state.caseSensitive, !queryComposing.current)
            }} />
          <Space wrap>
            <Button disabled={!state.current || !state.canReplace} onClick={() => onReplace(replacement, false)}>替换当前</Button>
            <Button ref={replaceAllRef} disabled={!canReview} onClick={openReview}>全部替换</Button>
          </Space>
        </div>
        {!state.canReplace && <Typography.Text type="secondary">替换前请等待编辑保存、图片上传和输入完成。</Typography.Text>}
      </>}
    </div>}
    {state.notice && <Typography.Paragraph role="status" style={{ marginBottom: 0 }}>{state.notice}</Typography.Paragraph>}
    {review && <Modal open width={440} className="document-find-review"
      title={deletingMatches ? '删除全部匹配？' : '确认全部替换'}
      transitionName="" maskTransitionName="" maskClosable={false} focusTriggerAfterClose={false}
      afterOpenChange={open => { if (open) focusDialogControl(cancelReviewRef.current) }}
      onCancel={() => closeReview(reviewChanged)}
      footer={<>
        <Button ref={cancelReviewRef} onClick={() => closeReview(reviewChanged)}>取消</Button>
        <Button type="primary" danger={deletingMatches} disabled={reviewChanged || !canReview}
          onClick={confirmReview}>{deletingMatches ? `删除 ${review.count} 处` : '确认替换'}</Button>
      </>}>
      <Typography.Paragraph>共 {review.count} 处匹配。{deletingMatches && '替换文字为空，确认后会删除匹配文字。'}</Typography.Paragraph>
      <dl className="document-find-review-terms">
        <dt>查找文字</dt><dd>{review.query}</dd>
        {!deletingMatches && <><dt>替换为</dt><dd>{review.replacement}</dd></>}
      </dl>
      {reviewChanged
        ? <Alert type="warning" showIcon message="正文或查找条件已变化，请返回核对匹配，再发起全部替换。" />
        : !canReview && <Alert type="warning" showIcon message="暂时无法替换。请确认编辑权限，并等待同步或输入完成。" />}
    </Modal>}
  </section>
}
