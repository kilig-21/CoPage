import { useEffect, useState } from 'react'
import { usePageRequest } from '../auth/PageSessionContext'
import { validateDocumentAssociation } from './projectOperation'
import { parseDocumentState } from './documentLifecycle'

// Only a document missing from the current results needs a separate visibility check.
export default function useReturnedDocument(docs, docId, projectId = null) {
  const request = usePageRequest()
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const missing = docs && Number.isSafeInteger(docId) && docId > 0 && !docs.some(doc => doc.id === docId)
  useEffect(() => {
    if (!missing) return
    const controller = new AbortController()
    function finish(status, title) {
      if (!controller.signal.aborted) setResult({ docs, docId, projectId, status, title, attempt })
    }
    const path = projectId === null ? '/doc/' + docId : '/projects/' + projectId + '/documents/' + docId
    request.get(path + '/state', { signal: controller.signal })
      .then(reply => {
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
  }, [missing, docs, docId, projectId, request, attempt])
  if (!missing) return null
  if (result?.docs !== docs || result.docId !== docId || result.projectId !== projectId) return { status: 'loading' }
  return { status: result.status, title: result.title, checking: result.attempt !== attempt, retry: () => setAttempt(attempt + 1) }
}
