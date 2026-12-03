import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Form, Input, Typography } from 'antd'
import { useLocation, useNavigate } from 'react-router-dom'
import request from '../api/request'
import { requestFailureMessage } from '../api/requestError'
import LazyUserGuide from '../components/LazyUserGuide'
import PasswordInput from '../components/PasswordInput'
import { captureLoginIdentity, safeReturnPath, saveSession } from '../auth/session'
import { confirmRegistrationReply, isDefinitiveRegistrationRejection, parseLoginReply } from '../auth/replies'

const demoAccounts = ['testA', 'testB']

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const [form] = Form.useForm()
  const [registering, setRegistering] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const guideTrigger = useRef(null)
  const submitButton = useRef(null)
  const passwordInput = useRef(null)
  const focusPasswordAfterRegistration = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeType, setNoticeType] = useState('success')
  const [registrationUncertain, setRegistrationUncertain] = useState(false)
  const requestControllerRef = useRef(null)
  useEffect(() => () => requestControllerRef.current?.abort(), [])
  useEffect(() => {
    if (registering || submitting || !focusPasswordAfterRegistration.current) return
    focusPasswordAfterRegistration.current = false
    passwordInput.current?.focus()
  }, [registering, submitting])

  async function onFinish(values) {
    if (requestControllerRef.current) return
    let expectedIdentity
    if (!registering) {
      try { expectedIdentity = captureLoginIdentity(localStorage) }
      catch (failure) { setError(failure.message); return }
    }
    const controller = new AbortController()
    requestControllerRef.current = controller
    setSubmitting(true)
    setError(''); setNotice(''); setNoticeType('success'); setRegistrationUncertain(false)
    const payload = { username: values.username.trim(), password: values.password,
      ...(registering ? { nickname: values.nickname?.trim() } : {}) }
    try {
      if (registering) {
        const response = await request.post('/auth/register', payload, { signal: controller.signal })
        if (controller.signal.aborted) return
        confirmRegistrationReply(response)
        focusPasswordAfterRegistration.current = true
        setNotice('注册成功，请用新账号登录')
        setRegistering(false)
        form.setFieldsValue({ password: '', confirmPassword: '' })
        return
      }
      const response = await request.post('/auth/login', payload, { signal: controller.signal })
      if (controller.signal.aborted) return
      const verified = parseLoginReply(response)
      saveSession(localStorage, { token: verified.token, username: verified.user.username }, { expectedIdentity })
      navigate(safeReturnPath(location.state?.from || '/home'), { replace: true })
    } catch (error) {
      if (!controller.signal.aborted) {
        if (registering && !isDefinitiveRegistrationRejection(error)) {
          setRegistrationUncertain(true)
          setError([requestFailureMessage(error, ''), '注册结果未确认，账号可能已经创建。请先用填写的账号尝试登录；若无法登录，再检查账号和密码或重新注册。'].filter(Boolean).join(' '))
        } else setError(requestFailureMessage(error))
      }
    } finally {
      if (requestControllerRef.current === controller) requestControllerRef.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  function fillDemoAccount(username) {
    form.setFieldsValue({ username, password: '123456' })
    setError('')
    submitButton.current?.focus()
  }

  return (
    <main className="auth-page">
      <section className="auth-story" aria-label="CoPage 协同文档">
        <div className="auth-brand"><img src="/favicon.svg" width="34" height="34" alt="" />CoPage</div>
        <h1>一页文档，<br />把工作连起来。</h1>
        <p>整理想法，分享资料，和同伴一起写。每篇文档都有明确的权限和保存状态，让你安心继续手上的工作。</p>
        <div className="auth-capabilities"><span>实时共同编辑</span><span>资料按项目整理</span><span>历史版本与找回</span></div>
      </section>
      <Card className="auth-card" bordered={false}>
        <Typography.Title level={2}>{registering ? '从这里开始协作' : '欢迎回来'}</Typography.Title>
        <Typography.Paragraph type="secondary">{registering ? '创建你的账号，开始整理第一篇文档。' : '登录账号，继续你的文档与协作。'}</Typography.Paragraph>
        {location.state?.loggedOut && <Alert type="info" showIcon message="已退出当前浏览器账号；原账号的本地草稿仍保留" />}
        {location.state?.logoutUnconfirmed && <Alert type="warning" showIcon message="当前浏览器登录已清除，未能确认服务端撤销；原账号的本地草稿仍保留" />}
        {location.state?.logoutCleanupFailed && <Alert type="warning" showIcon message="浏览器未能清除显示用的账号名，请允许本站保存数据后重新登录" />}
        {location.state?.passwordChanged && <Alert type="success" showIcon message="密码已更新，请用新密码重新登录；已有本地草稿仍保留" />}
        {location.state?.storageFailed && <Alert type="warning" showIcon message="浏览器未能清除旧登录信息，请允许本站保存数据后重新登录；密码更新已成功" />}
        {location.state?.expiredCleanupFailed && <Alert type="warning" showIcon message="浏览器未能完整清除失效的登录信息，请允许本站保存数据后重新登录；原账号草稿仍保留" />}
        {location.state?.expired && <Alert type="warning" showIcon message="登录已失效，请重新登录；未确认的本地草稿仍保留在此浏览器中" />}
        {location.state?.sessionChanged && <Alert type="info" showIcon message="登录状态已在其他页面更改，请重新登录；未确认的草稿仍保留在原账号下" />}
        {location.state?.backupHandled && <Alert type="info" showIcon message="请重新登录；未确认内容请从已保存的本地备份恢复" />}
        {error && <Alert type="error" showIcon message={error} action={registrationUncertain && <Button
          disabled={submitting} onClick={() => {
            setRegistering(false); setRegistrationUncertain(false); setError('')
            setNoticeType('info'); setNotice('请尝试登录确认账号是否已创建。')
            form.setFieldsValue({ confirmPassword: '', nickname: '' })
          }}>转到登录确认</Button>} />}
        {notice && <Alert type={noticeType} showIcon message={notice} />}
        {import.meta.env.DEV && !registering && <div className="auth-demo" role="group" aria-label="本地演示账号">
          <div className="auth-demo-heading"><strong>本地演示</strong><span>共用密码 123456</span></div>
          <div className="auth-demo-accounts">
            {demoAccounts.map(username => <Button key={username} disabled={submitting}
              aria-label={'填入演示账号 ' + username} onClick={() => fillDemoAccount(username)}>{username}</Button>)}
          </div>
        </div>}
        <Form form={form} layout="vertical" onFinish={onFinish} disabled={submitting}>
          <Form.Item label="用户名" name="username" normalize={value => value.trim()} rules={[
            { required: true, message: '请输入用户名' }, { min: 3, max: 50, message: '用户名需要 3～50 个字符' }]}>
            <Input autoComplete="username" maxLength={50} />
          </Form.Item>
          {registering && (
            <Form.Item label="昵称" name="nickname" rules={[{ max: 50, message: '昵称最多 50 字' }]}>
              <Input autoComplete="nickname" />
            </Form.Item>
          )}
          <Form.Item label="密码" name="password" rules={[{ required: true, message: '请输入密码' },
            ...(registering ? [{ min: 6, max: 64, message: '密码需要 6～64 个字符' }, { validator: (_, value) =>
              !value || new TextEncoder().encode(value).length <= 72 ? Promise.resolve() : Promise.reject(new Error('密码的 UTF-8 长度不能超过 72 字节')) }] : [])]}>
            <PasswordInput ref={passwordInput} autoComplete={registering ? 'new-password' : 'current-password'} />
          </Form.Item>
          {registering && <Form.Item label="确认密码" name="confirmPassword" dependencies={['password']} rules={[
            { required: true, message: '请再次输入密码' }, ({ getFieldValue }) => ({ validator: (_, value) =>
              !value || value === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('两次密码不一致')) }),
          ]}><PasswordInput visibilityLabel="确认密码" autoComplete="new-password" /></Form.Item>}
          <Button ref={submitButton} type="primary" htmlType="submit" loading={submitting} block>
            {registering ? '注册账号' : '登录'}
          </Button>
        </Form>
        <Button type="link" disabled={submitting} onClick={() => {
          const username = form.getFieldValue('username'); form.resetFields(); form.setFieldsValue({ username });
          setError(''); setNotice(''); setRegistrationUncertain(false); setRegistering(value => !value)
        }}>
          {registering ? '已有账号？返回登录' : '没有账号？注册'}
        </Button>
        <Button ref={guideTrigger} type="link" aria-haspopup="dialog" disabled={submitting} onClick={() => setShowGuide(true)}>使用指南</Button>
      </Card>
      {showGuide && <LazyUserGuide triggerRef={guideTrigger} onClose={() => setShowGuide(false)} />}
    </main>
  )
}
