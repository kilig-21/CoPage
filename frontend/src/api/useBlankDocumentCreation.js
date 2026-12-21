import { useEffect, useId, useRef, useState } from 'react'
import { App } from 'antd'
import { useLocation, useNavigate } from 'react-router-dom'
import { usePageSession } from '../auth/PageSessionContext'
import { useCreationTrackingWarning } from '../components/useCreationTrackingWarning'
import { documentHref } from '../navigation/documents'
import createDocumentRequest from './createDocument'
import { UNTITLED_DOCUMENT_TITLE } from './documentRename'
import { requestFailureMessage } from './requestError'

export default function useBlankDocumentCreation({ documentTitleFilterDraft } = {}) {
  const { message } = App.useApp()
  const feedbackKey = useId()
  const { identity } = usePageSession()
  const warnTracking = useCreationTrackingWarning()
  const location = useLocation()
  const navigate = useNavigate()
  const sourcePath = location.pathname + location.search + location.hash
  const [creating, setCreating] = useState(false)
  const [activeCreationKey, setActiveCreationKey] = useState(null)
  const attempt = useRef(null)
  const latestFilter = useRef(documentTitleFilterDraft)
  latestFilter.current = documentTitleFilterDraft

  useEffect(() => {
    setCreating(false)
    setActiveCreationKey(null)
    return () => {
      attempt.current?.abort()
      attempt.current = null
      message.destroy(feedbackKey)
    }
  }, [location.key, message, feedbackKey])

  function openCreatedDocument(data, focusBody = false) {
    navigate(documentHref(data.id, sourcePath), { state: {
      createdDocumentId: data.id,
      ...(latestFilter.current !== undefined ? { documentTitleFilterDraft: latestFilter.current } : {}),
      ...(focusBody ? { focusNewDocument: data.id } : {}),
    } })
  }

  async function createBlankDocument(event) {
    if (attempt.current) return
    const focusBody = event?.detail === 0
    const controller = new AbortController()
    attempt.current = controller
    setCreating(true)
    try {
      const response = await createDocumentRequest('/doc', { title: UNTITLED_DOCUMENT_TITLE }, {
        signal: controller.signal,
        expectedIdentity: identity,
        onPrepared: record => {
          if (!controller.signal.aborted) setActiveCreationKey(record.key)
        },
      })
      if (controller.signal.aborted) return
      message.destroy(feedbackKey)
      warnTracking(response)
      openCreatedDocument(response.data, focusBody)
    } catch (error) {
      if (controller.signal.aborted) return
      setActiveCreationKey(null)
      const detail = requestFailureMessage(error, '')
      const retry = '创建结果未确认。可以重试本次创建，或先刷新列表核对。相同请求不会重复创建文档。'
      message.error({
        key: feedbackKey,
        content: error?.code === 400 && detail ? detail : [detail, retry].filter(Boolean).join(' '),
      })
    } finally {
      if (attempt.current === controller) attempt.current = null
      if (!controller.signal.aborted) setCreating(false)
    }
  }

  return { creating, activeCreationKey, createBlankDocument, openCreatedDocument, creationIdentity: identity }
}
