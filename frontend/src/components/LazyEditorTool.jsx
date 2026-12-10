import { Component, Suspense, useEffect, useRef, useState } from 'react'
import { Button, Modal } from 'antd'
import { reportFrontendError } from '../observability/frontendErrors'
import { focusDialogControl, useEditorToolDialogEscape } from './dialogFocus'

function ToolNotice({ label, failed = false, triggerRef, onClose }) {
  const [showLoading, setShowLoading] = useState(false)
  const closeButton = useRef(null)
  useEditorToolDialogEscape(onClose, triggerRef)

  useEffect(() => {
    if (failed) return
    const timer = setTimeout(() => setShowLoading(true), 180)
    return () => clearTimeout(timer)
  }, [failed])

  if (!failed && !showLoading) return null

  return <Modal open width={400} className="document-transfer-modal"
    title={failed ? `无法打开${label}` : `正在打开${label}`}
    closable={false} maskClosable={false} focusTriggerAfterClose={false} onCancel={onClose}
    afterOpenChange={open => { if (open) focusDialogControl(closeButton.current) }}
    footer={<Button ref={closeButton} onClick={onClose}>{failed ? '关闭提示' : '取消打开'}</Button>}>
    <div role={failed ? 'alert' : 'status'}>
      {failed ? '可以继续编辑。等修改保存后，请检查网络并刷新页面再打开。' : '正在加载工具，请稍候。'}
    </div>
  </Modal>
}

class ToolBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) { reportFrontendError('render', error) }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export default function LazyEditorTool({ label, triggerRef, onClose, children }) {
  const notice = { label, triggerRef, onClose }
  return <ToolBoundary fallback={<ToolNotice {...notice} failed />}>
    <Suspense fallback={<ToolNotice {...notice} />}>
      {children}
    </Suspense>
  </ToolBoundary>
}
