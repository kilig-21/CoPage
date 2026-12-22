import { Button } from 'antd'
import { useNavigate } from 'react-router-dom'
import usePendingCopies from '../api/usePendingCopies'

export default function PendingCopyHint({ sourceId }) {
  const pending = usePendingCopies(), navigate = useNavigate()
  if (!pending.records.some(record => record.sourceId === sourceId)) return null
  return <div className="editor-output-result" data-result="warning">
    <span role="status">副本创建结果未确认。</span>
    <Button type="link" onClick={() => navigate('/docs?scope=owned', {
      state: { pendingCopySourceId: sourceId },
    })}>查看待确认副本</Button>
  </div>
}
