import { Alert, Button } from 'antd'
import { useLocation } from 'react-router-dom'
import useReturnedDocument from '../api/useReturnedDocument'
import useDocumentReturnFocus, { useDocumentReturnTarget } from '../navigation/useDocumentReturnFocus'
import ReturnedDocumentLink from './ReturnedDocumentLink'

export default function ReturnedDocumentNotice({ docs, sourcePath, filterDraft, complete = false }) {
  const target = useDocumentReturnTarget(useLocation())
  const docId = target?.returnDocumentId
  const created = Boolean(docId && target.createdDocumentId === docId)
  const fromList = created || target?.listedDocumentId === docId
  const returned = useReturnedDocument(fromList && !complete ? docs : null, docId, { created })
  useDocumentReturnFocus(Boolean(docs) && returned?.status !== 'loading' && returned?.status !== 'failed')
  if (!returned) return null

  const description = created ? '刚建的文档' : '刚查看的文档'
  const loading = '正在核对' + description + '…'
  if (returned.status === 'loading') return <p role="status">{loading}</p>
  if (returned.status === 'unavailable') return <p role="status">{description}已移入回收站或无法访问。</p>
  if (returned.status === 'failed') return <Alert type="warning" showIcon
    message={returned.checking ? loading : '暂时无法核对' + description}
    action={<Button loading={returned.checking} aria-busy={returned.checking} onClick={returned.retry}>重试核对</Button>} />
  return <ReturnedDocumentLink docId={docId} title={returned.title} label={'打开' + description}
    sourcePath={sourcePath} state={{
      resumeDocumentReading: docId,
      ...(created ? { createdDocumentId: docId } : {}),
      ...(filterDraft !== undefined ? { documentTitleFilterDraft: filterDraft } : {}),
    }} />
}
