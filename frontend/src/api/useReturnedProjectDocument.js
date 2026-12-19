import { useEffect, useState } from 'react'
import { usePageRequest } from '../auth/PageSessionContext'
import { validateDocumentAssociation } from './projectOperation'

// Only a document missing from the current results needs a separate visibility check.
export default function useReturnedProjectDocument(project, docId) {
  const request = usePageRequest()
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!project || !docId) return
    const controller = new AbortController()
    function finish(status, title) {
      if (!controller.signal.aborted) setResult({ project, docId, status, title })
    }
    request.get('/projects/' + project.id + '/documents/' + docId + '/state', { signal: controller.signal })
      .then(({ data }) => {
        validateDocumentAssociation(project.id, docId, data)
        if (data.associationId && !data.projectArchived) finish('visible', data.docTitle)
        else finish('unavailable')
      })
      .catch(error => finish([401, 403, 404].includes(error?.code) ? 'unavailable' : 'failed'))
    return () => controller.abort()
  }, [project, docId, request])
  if (!project || !docId) return null
  return result?.project === project && result.docId === docId ? result : { status: 'loading' }
}
