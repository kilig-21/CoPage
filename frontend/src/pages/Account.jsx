import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Form, Input, Layout, Space, Spin, Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import { usePageRequest } from '../auth/PageSessionContext'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import PasswordInput from '../components/PasswordInput'
import { expireSession } from '../auth/session'
import { createAccountSettings, isAccountSessionFailure } from '../api/accountSettings'
import '../styles/account.css'

export default function Account() {
  const request = usePageRequest()
  const navigate = useNavigate()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [pendingAction, setPendingAction] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [feedbackFor, setFeedbackFor] = useState('')
  const [sessionBlocked, setSessionBlocked] = useState(false)
  const [nicknameForm] = Form.useForm()
  const [passwordForm] = Form.useForm()
  const alive = useRef(true)
  const mutation = useRef(null)
  const settings = useRef(null)
  const feedback = useRef(null)
  const nicknameAction = useRef(null)
  const passwordAction = useRef(null)
  const savingNickname = pendingAction === 'nickname'
  const changingPassword = pendingAction === 'password'
  const busy = pendingAction !== null
  const accountSettings = useCallback(() => {
    if (!settings.current) settings.current = createAccountSettings({ storage: localStorage,
      get: (...args) => request.get(...args), put: (...args) => request.put(...args), post: (...args) => request.post(...args) })
    return settings.current
  }, [request])
  const relogin = () => navigate('/login', { replace: true, state: { sessionChanged: true, from: '/account' } })
  useLayoutEffect(() => {
    if (!pendingAction) return
    const action = (pendingAction === 'nickname' ? nicknameAction : passwordAction).current
    if (action?.closest('form')?.contains(document.activeElement)) {
      action.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }, [pendingAction])
  useEffect(() => {
    if (!error && !notice) return
    const action = (feedbackFor === 'nickname' ? nicknameAction : passwordAction).current
    if (!action || !feedback.current) return
    const bounds = action.getBoundingClientRect()
    const headerBottom = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom || 0
    // 仍在查看本次操作时显示附近的结果；已经滚动离开则不拉回，也不移动键盘焦点。
    if (bounds.bottom > Math.max(0, headerBottom) && bounds.top < window.innerHeight) {
      feedback.current.style.scrollMarginTop = `${Math.max(0, headerBottom) + 12}px`
      feedback.current.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }, [error, notice, feedbackFor])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; mutation.current?.abort() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setLoadError('')
    Promise.resolve().then(() => accountSettings().read(controller.signal))
      .then(verified => {
        if (controller.signal.aborted) return
        setProfile(verified); nicknameForm.setFieldsValue({ nickname: verified.nickname || verified.username })
      })
      .catch(failure => {
        if (!controller.signal.aborted) {
          if (isAccountSessionFailure(failure)) setSessionBlocked(true)
          setLoadError(isAccountSessionFailure(failure) || failure?.reason === 'ACCOUNT_PROFILE_RESPONSE'
            ? failure.message : '账号信息暂时无法读取，请检查连接后重试。')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [refresh, nicknameForm, accountSettings])
  async function saveNickname(values) {
    if (mutation.current || sessionBlocked) return
    const controller = new AbortController(); mutation.current = controller
    setPendingAction('nickname'); setError(''); setNotice(''); setFeedbackFor('nickname')
    try {
      const submittedNickname = values.nickname.trim()
      const verified = await accountSettings().saveNickname(profile, submittedNickname, controller.signal)
      if (alive.current && !controller.signal.aborted) {
        setProfile(verified); nicknameForm.setFieldsValue({ nickname: verified.nickname }); setNotice('昵称已保存。重新打开文档后将使用新昵称。')
      }
    } catch (failure) {
      if (alive.current && !controller.signal.aborted) {
        if (isAccountSessionFailure(failure)) setSessionBlocked(true)
        setError(isAccountSessionFailure(failure) ? failure.message
          : failure?.code === 400 && failure?.reason !== 'ACCOUNT_PROFILE_RESPONSE'
            ? failure.message || '昵称不符合要求，请修改后重试。'
            : '昵称保存结果未确认，当前输入已保留。可以重新保存相同昵称，或重新打开账号页核对当前资料。')
      }
    }
    finally {
      if (mutation.current === controller) mutation.current = null
      if (alive.current && !controller.signal.aborted) setPendingAction(null)
    }
  }
  async function changePassword(values) {
    if (mutation.current || sessionBlocked) return
    const controller = new AbortController(); mutation.current = controller
    setPendingAction('password'); setError(''); setNotice(''); setFeedbackFor('password')
    try {
      const currentSettings = accountSettings()
      await currentSettings.changePassword({ currentPassword: values.currentPassword, newPassword: values.newPassword }, controller.signal)
      if (!alive.current || controller.signal.aborted) return
      passwordForm.resetFields()
      let storageFailed = false
      try {
        if (!expireSession(localStorage, currentSettings.token, result => { storageFailed = result.cleanupFailed })) return
      } catch { storageFailed = true }
      navigate('/login', { replace: true, state: { passwordChanged: true, storageFailed, from: '/account' } })
    } catch (failure) {
      if (alive.current && !controller.signal.aborted) {
        if (isAccountSessionFailure(failure)) setSessionBlocked(true)
        setError(isAccountSessionFailure(failure) ? failure.message : failure.code === 400 ? failure.message
          : '密码更新结果未确认，请先用新密码尝试登录；若无效再用原密码。已有本地草稿仍保留。')
      }
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (alive.current && !controller.signal.aborted) setPendingAction(null)
    }
  }
  return <Layout className="app-shell">
    <WorkspaceHeader title="账号设置" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap account-page">
      <WorkspacePageHeading title="我的账号" />
      {loadError && <Alert type="error" showIcon message={loadError} action={sessionBlocked
        ? <Button onClick={relogin}>重新登录</Button> : <Button onClick={() => setRefresh(value => value + 1)}>重试</Button>} />}
      <Spin spinning={loading}>
        {profile && <Space direction="vertical" className="account-settings" size="large">
          <Card title="个人信息">
            <Typography.Paragraph>用户名：{profile.username}（用于登录和添加协作者，不能修改）</Typography.Paragraph>
            <Form form={nicknameForm} layout="vertical" disabled={sessionBlocked} onFinish={saveNickname}>
              <Form.Item label="昵称" name="nickname" rules={[{ required: true, whitespace: true, message: '请输入昵称' }, { max: 50, message: '昵称最多50个字符' }]}>
                <Input maxLength={50} autoComplete="nickname" readOnly={busy} />
              </Form.Item>
              <div ref={nicknameAction} className="account-submit">
                <Button type="primary" htmlType="submit" disabled={sessionBlocked || changingPassword} loading={savingNickname}
                  aria-busy={savingNickname} aria-disabled={savingNickname || undefined}>
                  {savingNickname ? '正在保存昵称…' : '保存昵称'}
                </Button>
              </div>
            </Form>
            {feedbackFor === 'nickname' && (error || notice) && <div ref={feedback} className="account-feedback">
              {error ? <Alert type="error" showIcon message={error} action={sessionBlocked && <Button onClick={relogin}>重新登录</Button>} />
                : <Alert type="success" showIcon role="status" message={notice} />}
            </div>}
          </Card>
          <Card title="修改密码">
            <Typography.Paragraph>修改后所有旧登录将失效，请用新密码重新登录。文档、成员权限和本地未确认草稿会保留。</Typography.Paragraph>
            <Form form={passwordForm} layout="vertical" disabled={sessionBlocked} onFinish={changePassword}>
              <Form.Item label="原密码" name="currentPassword" rules={[{ required: true, message: '请输入原密码' }]}><PasswordInput visibilityLabel="原密码" autoComplete="current-password" readOnly={busy} /></Form.Item>
              <Form.Item label="新密码" name="newPassword" rules={[{ required: true, whitespace: true, message: '请输入新密码' }, { min: 6, max: 64, message: '新密码需要6～64个字符' }, { validator: (_, value) =>
                !value || new TextEncoder().encode(value).length <= 72 ? Promise.resolve() : Promise.reject(new Error('新密码的UTF-8长度不能超过72字节')) }]}><PasswordInput visibilityLabel="新密码" autoComplete="new-password" readOnly={busy} /></Form.Item>
              <Form.Item label="确认新密码" name="confirmPassword" dependencies={['newPassword']} rules={[{ required: true, message: '请再次输入新密码' }, ({ getFieldValue }) => ({ validator: (_, value) =>
                !value || value === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('两次新密码不一致')) })]}><PasswordInput visibilityLabel="确认新密码" autoComplete="new-password" readOnly={busy} /></Form.Item>
              <div ref={passwordAction} className="account-submit">
                <Button type="primary" htmlType="submit" disabled={sessionBlocked || savingNickname} loading={changingPassword}
                  aria-busy={changingPassword} aria-disabled={changingPassword || undefined}>
                  {changingPassword ? '正在更新密码…' : '更新密码并重新登录'}
                </Button>
              </div>
            </Form>
            {feedbackFor === 'password' && error && <div ref={feedback} className="account-feedback">
              <Alert type="error" showIcon message={error} action={sessionBlocked && <Button onClick={relogin}>重新登录</Button>} />
            </div>}
          </Card>
        </Space>}
      </Spin>
    </main>
  </Layout>
}
