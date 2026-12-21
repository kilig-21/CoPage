import { useEffect, useState } from 'react'
import { usePageRequest } from '../auth/PageSessionContext'
import { validateDocumentAssociation } from './projectOperation'
import { parseDocumentState } from './documentLifecycle'
import { parseDocumentRenameReply } from './documentRename'

// Only a document missing from the current results needs a separate visibility check.
export default function useReturnedDocument(docs, docId, { projectId = null, created = false } = {}) {
  const request = usePageRequest()
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const missing = docs && Number.isSafeInteger(docId) && docId > 0 && !docs.some(doc => doc.id === docId)
  useEffect(() => {
    if (!missing) return
    const controller = new AbortController()
    function finish(status, title) {
      if (!controller.signal.aborted) setResult({ docs, docId, projectId, created, status, title, attempt })
    }
    const path = projectId === null ? '/doc/' + docId : '/projects/' + projectId + '/documents/' + docId
    // /state 只允许所有者核对删除状态。已有行可能是协作者的文档，按当前访问权限读取标题。
    const endpoint = projectId === null && !created ? '/metadata' : '/state'
    request.get(path + endpoint, { signal: controller.signal })
      .then(reply => {
        if (endpoint === '/metadata') return finish('visible', parseDocumentRenameReply(reply, docId).title)
        if (projectId === null) {
          const doc = parseDocumentState(reply, docId)
          return doc.deleted ? finish('unavailable') : finish('visible', doc.title)
        }
        const { data } = reply
        validateDocumentAssociation(projectId, docId, data)
        if (data.associationId && !data.projectArchived) finish('visible', data.docTitle)
        else finish('unavailable')
      })
      .catch(error => finish([401, 403, 404].includes(error?.code) ? 'unavailable' : 'failed'))
    return () => controller.abort()
  }, [missing, docs, docId, projectId, created, request, attempt])
  if (!missing) return null
  if (result?.docs !== docs || result.docId !== docId || result.projectId !== projectId || result.created !== created) return { status: 'loading' }
  return { status: result.status, title: result.title, checking: result.attempt !== attempt, retry: () => setAttempt(attempt + 1) }
}
