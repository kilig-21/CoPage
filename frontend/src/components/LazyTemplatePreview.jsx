import { Component, lazy, Suspense } from 'react'
import { Alert } from 'antd'

const DocumentPreview = lazy(() => import('./DocumentPreview'))

class PreviewBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <Alert type="error" showIcon message="模板预览加载失败"
        description="关闭窗口，刷新后重试。" />
    }
    return this.props.children
  }
}

export default function LazyTemplatePreview({ content, label }) {
  return <PreviewBoundary>
    <Suspense fallback={<p className="template-preview-loading" role="status">正在加载模板预览…</p>}>
      <DocumentPreview content={content} label={label} />
    </Suspense>
  </PreviewBoundary>
}
