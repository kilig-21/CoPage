import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Card, Input, Layout, List, Modal, Space, Typography } from 'antd'
import { ArrowRightOutlined } from '@ant-design/icons'
import ListEmptyState from '../components/ListEmptyState'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import { usePageSession } from '../auth/PageSessionContext'
import createDocument from '../api/createDocument'
import { useCreationTrackingWarning } from '../components/useCreationTrackingWarning'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspacePageHeading from '../components/WorkspacePageHeading'
import WorkspaceSegments from '../components/WorkspaceSegments'
import LazyTemplatePreview from '../components/LazyTemplatePreview'
import TemplateDocumentTitle from '../components/TemplateDocumentTitle'
import { focusDialogControl, useDialogEscapeFallback } from '../components/dialogFocus'

import { templateCategories as categories } from '../templates/categories'

const categoryOptions = [{ label: '全部', value: 'all' }, ...Object.entries(categories).map(([value, label]) => ({ value, label }))]

export default function Templates() {
  const warnTracking = useCreationTrackingWarning()
  const pageSession = usePageSession()
  const request = pageSession.request
  const navigate = useNavigate()
  const location = useLocation()
  const sourcePath = location.pathname + location.search + location.hash
  const creationIdentity = useRef(pageSession.identity)
  const [params, setParams] = useSearchParams()
  const category = Object.hasOwn(categories, params.get('category')) ? params.get('category') : 'all'
  const keyword = (params.get('keyword') || '').slice(0, 200).trim()
  const [input, setInput] = useState(keyword)
  const [templates, setTemplates] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [createError, setCreateError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [selected, setSelected] = useState(null)
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [submittedTitle, setSubmittedTitle] = useState('')
  const createController = useRef(null)
  const attempted = useRef(null)
  const previewTrigger = useRef(null)
  const titleField = useRef(null)
  const createForm = useId()
  function closePreview() {
    if (creating || createController.current) return
    setSelected(null)
    if (!uncertain) setCreateError('')
  }
  useDialogEscapeFallback(closePreview, () => Boolean(selected) && !creating && !createController.current, previewTrigger)
  useEffect(() => {
    if (attempted.current) {
      setUncertain(true); setSubmittedTitle(attempted.current.title)
      setCreateError('创建结果未确认，可安全重试本次创建，或先核对我的文档。')
    }
    createController.current?.abort(); createController.current = null
    setSelected(null); setCreating(false)
    return () => createController.current?.abort()
  }, [location.key])
  useEffect(() => setInput(keyword), [keyword])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setLoadError(''); setTemplates(null)
    request.get('/doc/templates', { signal: controller.signal })
      .then(response => { if (!controller.signal.aborted) setTemplates(response.data) })
      .catch(ex => { if (!controller.signal.aborted) setLoadError([400, 403, 404].includes(ex?.code) ? ex.message : '模板未能加载，请重试。') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [refresh, request])
  const filtered = (templates || []).filter(template => (category === 'all' || template.category === category) &&
    (!keyword || (template.title + ' ' + template.description).toLocaleLowerCase().includes(keyword.toLocaleLowerCase())))
  const filter = (nextCategory, nextKeyword) => setParams({
    ...(nextCategory !== 'all' ? { category: nextCategory } : {}),
    ...(nextKeyword ? { keyword: nextKeyword } : {}),
  })
  const review = () => navigate('/docs?' + new URLSearchParams({ scope: 'owned', keyword: submittedTitle }).toString())
  async function create() {
    const target = attempted.current || (selected ? { templateId: selected.id, title: title.trim() } : null)
    if (createController.current || !target || (!attempted.current && (!templates || loading))) return
    if (!target.title) { setCreateError('请输入文档标题'); return }
    const controller = new AbortController()
    createController.current = controller
    attempted.current = target
    setCreating(true); setCreateError(''); setSubmittedTitle(target.title)
    try {
      const response = await createDocument('/doc', { title: target.title, templateId: target.templateId },
        { signal: controller.signal, expectedIdentity: creationIdentity.current })
      if (!controller.signal.aborted) {
        warnTracking(response)
        attempted.current = null
        navigate(documentHref(response.data.id, sourcePath))
      }
    } catch (ex) {
      if (!controller.signal.aborted) {
        const rejected = [400, 401, 403, 404].includes(ex?.code)
        if (rejected && ex.code !== 401) attempted.current = null
        setUncertain(!rejected)
        setCreateError(rejected ? ex.message : '创建结果未确认，可安全重试本次创建，或先核对我的文档。')
      }
    } finally {
      if (createController.current === controller) createController.current = null
      if (!controller.signal.aborted) setCreating(false)
    }
  }
  return <Layout className="app-shell">
    <WorkspaceHeader title="模板中心" />
    <main id="workspace-main" tabIndex={-1} className="content-wrap template-center builtin-templates">
      <WorkspacePageHeading title="选择模板" description="预览后创建一篇独立文档。">
        <Button onClick={() => navigate('/templates?source=personal')}>我的模板</Button>
      </WorkspacePageHeading>
      {loadError && <Alert type="error" showIcon message={loadError} action={<Button disabled={loading} onClick={() => setRefresh(n => n + 1)}>重试读取</Button>} />}
      {uncertain && !selected && <Alert className="creation-review-alert" type="warning" showIcon message={createError}
        description={'待确认文档：' + submittedTitle} action={<Space wrap>
          <Button disabled={creating} loading={creating} onClick={create}>重试本次创建</Button>
          <Button disabled={creating} onClick={review}>核对我的文档</Button>
        </Space>} />}
      <div className="builtin-template-controls">
        <WorkspaceSegments label="模板分类" value={category} options={categoryOptions} disabled={creating}
          onChange={value => filter(value, keyword)} />
        <Input.Search className="cp-secondary-search" aria-label="筛选模板" maxLength={200} value={input} disabled={creating} placeholder="搜索模板名称或用途"
          onChange={e => setInput(e.target.value)} onSearch={value => filter(category, value.trim())} enterButton="筛选" />
        {templates && <div className="builtin-template-summary">
          <Typography.Text type="secondary" role="status">找到 {filtered.length} 个模板</Typography.Text>
          {(category !== 'all' || keyword) && <Button type="text" disabled={creating} onClick={() => filter('all', '')}>清除筛选</Button>}
        </div>}
      </div>
      <List rowKey="id" loading={{ spinning: loading, tip: '正在加载…' }} grid={{ gutter: 16, xs: 1, sm: 1, md: 2, lg: 3, xl: 3, xxl: 3 }}
        dataSource={filtered} locale={{ emptyText: !templates ? '模板列表暂不可用' : <ListEmptyState description="没有匹配的模板，试试其他分类或关键词" /> }}
        renderItem={template => <List.Item><Card className="builtin-template-card">
          <h2>{template.title}</h2>
          <span className="builtin-template-category">{categories[template.category] || '通用'}</span>
          <Typography.Paragraph>{template.description}</Typography.Paragraph>
          <Button type="text" icon={<ArrowRightOutlined aria-hidden="true" />} iconPosition="end"
            aria-label={'预览并使用' + template.title} disabled={loading || creating || uncertain}
            onClick={event => {
              previewTrigger.current = event.currentTarget
              setSelected(template); setTitle(template.title); setCreateError('')
            }}>预览模板</Button>
        </Card></List.Item>} />
      <Link to="/docs">也可以返回我的文档创建空白文档</Link>
    </main>
    <Modal className="builtin-template-modal" title={selected ? '使用' + selected.title : '使用模板'} open={Boolean(selected)} width={720}
      onCancel={closePreview} afterOpenChange={open => { if (open) focusDialogControl(titleField.current?.input) }}
      closable={!creating} maskClosable={!creating} keyboard={!creating} footer={[
        <Button key="close" disabled={creating} onClick={closePreview}>关闭</Button>,
        uncertain && <Button key="review" disabled={creating} onClick={review}>核对我的文档</Button>,
        <Button key="create" type="primary" htmlType="submit" form={createForm} loading={creating} aria-busy={creating}
          disabled={!title.trim() || !templates || loading}>{creating ? '正在创建…' : uncertain ? '重试本次创建' : '创建文档'}</Button>,
      ]}>
      {createError && selected && <Alert type={uncertain ? 'warning' : 'error'} showIcon message={createError} />}
      <Typography.Paragraph>创建后可自由编辑；模板内容会作为文档的初始版本保留。</Typography.Paragraph>
      <TemplateDocumentTitle formId={createForm} inputRef={titleField} label="新文档标题" title={title} onChange={setTitle}
        busy={creating} uncertain={uncertain} onCreate={create} />
      {selected && <LazyTemplatePreview content={selected.content} label="模板内容预览" />}
    </Modal>
  </Layout>
}
