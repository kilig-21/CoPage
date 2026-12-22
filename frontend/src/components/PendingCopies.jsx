import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Alert, Button, Card, List, Space, Typography } from 'antd'
import { confirmCopy } from '../api/copyDocuments'
import usePendingCopies, { sameCopyIdentity } from '../api/usePendingCopies'
import { usePageSession } from '../auth/PageSessionContext'
import { useCreationTrackingWarning } from './useCreationTrackingWarning'
import { focusWorkspaceRegion } from '../navigation/focusWorkspaceRegion'

export default function PendingCopies({ onCreated }) {
  const warnTracking = useCreationTrackingWarning()
  const pageSession = usePageSession()
  const pending = usePendingCopies()
  const location = useLocation()
  const [error, setError] = useState(null), [busy, setBusy] = useState(null)
  const failed = error && pending.records.find(record => record.key === error.key)
  const requested = failed || pending.records.find(record => record.sourceId === location.state?.pendingCopySourceId)
  const handled = useRef(null), confirmButton = useRef(null)
  const description = useId()
  useLayoutEffect(() => {
    const intent = failed ? error : location.key
    const button = confirmButton.current
    if (busy || pending.loading || !requested || handled.current === intent || !button) return
    handled.current = intent
    const active = document.activeElement
    const main = document.getElementById('workspace-main')
    if (failed) {
      if (!error.refocus || (active !== document.body && active !== button)) return
    } else if (active !== document.body && active !== main && active !== main?.querySelector('h1')) return
    const row = button.closest('.ant-list-item') ?? button
    const { top, bottom } = row.getBoundingClientRect()
    const header = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom ?? 0
    if (top < header + 4 || bottom > window.innerHeight - 4) {
      focusWorkspaceRegion(button, bottom - top > window.innerHeight - header - 24 ? button : row)
    } else button.focus({ preventScroll: true })
  }, [location.key, requested, failed, error, busy, pending.loading])
  const alive = useRef(false), attempt = useRef(null)
  useEffect(() => {
    alive.current = true
    const cancel = () => { const old = attempt.current; attempt.current = null; old?.controller.abort(); if (alive.current) { setBusy(null); setError(null) } }
    const storageChanged = () => { if (attempt.current && !sameCopyIdentity(attempt.current.identity)) cancel() }
    window.addEventListener('storage', storageChanged)
    window.addEventListener('copage-auth-changed', cancel)
    return () => { alive.current = false; cancel(); window.removeEventListener('storage', storageChanged); window.removeEventListener('copage-auth-changed', cancel) }
  }, [])
  async function confirm(summary, trigger) {
    if (attempt.current || !pageSession.current() || !sameCopyIdentity(pending.identity)) return
    const next = { controller: new AbortController(), identity: pageSession.identity, accepted: false }
    const refocus = document.activeElement === trigger
    attempt.current = next; setBusy(summary.key); setError(null)
    const current = () => alive.current && attempt.current === next && !next.controller.signal.aborted && sameCopyIdentity(next.identity)
    try {
      let response = await confirmCopy(summary, pageSession.options({ signal: next.controller.signal, deferCleanup: true }))
      if (!current()) return
      response = await response.confirmTracking()
      if (!current()) return
      warnTracking(response)
      next.accepted = true
      onCreated(response.data)
    } catch (failure) {
      if (current()) setError({ key: summary.key, refocus,
        message: next.accepted ? '副本已确认，页面未能打开，请从我的文档查看已创建副本。'
          : failure?.message || '暂时无法确认原副本，原记录保留，可稍后继续。' })
    } finally {
      if (attempt.current === next) { attempt.current = null; if (alive.current) setBusy(null) }
    }
  }
  if (!pending.records.length && !pending.error && !error) return null
  return <Card className="copy-creation-review" role="region" aria-label="待确认的副本"
    title="待确认的副本" extra={<Button disabled={Boolean(busy) || pending.loading} onClick={pending.refresh}>刷新记录</Button>}>
    <Typography.Paragraph>这些创建尚未取得确认。即使来源已删除或撤权，仍可确认已经创建的私人副本；未创建的请求仍须通过现时来源权限检查。</Typography.Paragraph>
    <Typography.Paragraph type="secondary">原来源、标题与创建标识按当前账号和服务保存在本浏览器，不保存正文。关闭标签或重登原账号后仍可主动确认，不会自动重发；清除站点数据或换浏览器可能失去记录。</Typography.Paragraph>
    {pending.error && <Alert type="warning" showIcon message={pending.error} />}
    {error && !failed && !pending.loading && <Alert type="warning" showIcon message={error.message} />}
    <List rowKey="key" dataSource={pending.records} renderItem={(record, index) => <List.Item actions={[
      <Button key="confirm" ref={record === requested ? confirmButton : null}
        aria-describedby={description + '-' + index} aria-busy={busy === record.key}
        loading={busy === record.key} disabled={Boolean(busy && busy !== record.key) || pending.loading}
        onClick={event => confirm(record, event.currentTarget)}>确认原副本</Button>,
    ]}>
      <List.Item.Meta id={description + '-' + index}
        title={record.body.title || '使用来源默认标题的副本'} description={<Space direction="vertical" size={2}>
        <span>来源文档 #{record.sourceId}</span><span>准备于 {new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
        {record === failed && <Alert type="warning" showIcon message={error.message} />}
      </Space>} />
    </List.Item>} />
  </Card>
}
