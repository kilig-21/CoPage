import { Alert, Button } from 'antd'
import { Link } from 'react-router-dom'

const counters = [
  ['activeGroupCount', '我加入的小组', '/groups'],
  ['personalProjectCount', '个人项目', '/projects?scope=personal'],
  ['groupProjectCount', '小组项目', '/projects?scope=group'],
  ['personalTemplateCount', '我的模板', '/templates?source=personal'],
]

export default function WorkspaceOverview({ data, loading, error, retry }) {
  return <section className="cp-workbench-index-section" aria-labelledby="workbench-organization-title">
    <div className="cp-workbench-index-heading">
      <h3 id="workbench-organization-title">小组与项目</h3>
      <Button type="text" loading={loading} aria-busy={loading} aria-disabled={loading}
        aria-describedby={error ? 'workbench-organization-error' : undefined}
        onClick={retry}>{loading ? '加载中' : error ? '重试概览' : '刷新概览'}</Button>
    </div>
    <p className={loading ? 'cp-workbench-index-status' : 'cp-workbench-sr-only'} role="status">
      {loading ? '正在加载小组与项目…' : data ? '小组与项目概览已加载' : ''}
    </p>
    {error && <Alert id="workbench-organization-error" className="cp-workbench-index-error" type="error" showIcon message={error} />}
    {data && <div className="cp-workbench-index-links">
      {counters.map(([key, label, path]) => <Link key={key} to={path} aria-label={'查看' + label + '，共' + data[key] + '个'}>
        <span>{label}</span><strong>{data[key]}</strong>
      </Link>)}
    </div>}
    {!loading && !data && !error && <p className="cp-workbench-index-status">重试后可查看当前组织资料。</p>}
  </section>
}
