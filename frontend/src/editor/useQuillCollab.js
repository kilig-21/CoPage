import { useCallback, useEffect, useRef, useState } from 'react'
import Quill from 'quill'
import 'quill/dist/quill.snow.css'
import CollabSocket from '../ws/CollabSocket'
import CollabClient, { collabConnectionLabel } from '../ws/CollabClient'
import { usePageSession } from '../auth/PageSessionContext'
import { requestFailureMessage } from '../api/requestError'
import { parseDocumentRenameReply } from '../api/documentRename'
import { createReconnectSessionCheck, expireSession } from '../auth/session'
import { IMAGE_ACCEPT, createImageInsertion, finishImageInsertion, imageValidationError, uploadEditorImage } from './imageUpload'
import RemoteCursorLayer from './RemoteCursorLayer'
import { DOCUMENT_FORMATS } from './formats'
import { configureEditorToolbar } from './toolbar'
import { configureLinkEditor, editDocumentLinkShortcut, normalizePastedLinks } from './links'
import { clipboardPasteError, configureClipboardImages } from './clipboardImages'
import { createCompositionInbox } from './compositionInbox'
import { createEditCapacityGuard } from './editCapacityGuard'
import { createDraftBackup } from './draftBackup'
import { createDraftPersistence } from './draftPersistence'
import { readDraftRecords, recoveryCandidates } from './draftRecords'
import { createSkippedDraftNotice } from './skippedDraftNotice'
import { createDocumentFind, EMPTY_DOCUMENT_FIND } from './documentFind'
import { createDocumentImages, EMPTY_DOCUMENT_IMAGES } from './documentImages'
import { loadPrivateImages, registerPrivateImageBlot } from './privateImages'

function createClientId() {
  return globalThis.crypto?.randomUUID?.() ?? `client-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export default function useQuillCollab(docId, draftSelection, visibleTextTop) {
  const pageSession = usePageSession()
  const request = pageSession.request
  const editorHostRef = useRef(null)
  const toolbarHostRef = useRef(null)
  const quillRef = useRef(null)
  const [connection, setConnection] = useState('未连接')
  const [users, setUsers] = useState([])
  const [error, setError] = useState('')
  const [editCapacityNotice, setEditCapacityNotice] = useState('')
  const [imageIssue, setImageIssue] = useState(null)
  const [loadErrorCode, setLoadErrorCode] = useState(null)
  const [title, setTitle] = useState('')
  const [saveStatus, setSaveStatus] = useState('等待同步')
  const [titleNotice, setTitleNotice] = useState(null)
  const refreshTitleRef = useRef(null)
  const [permission, setPermission] = useState(0)
  const [isOwner, setIsOwner] = useState(false)
  const [recoveryDraft, setRecoveryDraft] = useState(null)
  const [conflictCopy, setConflictCopy] = useState(null)
  const [permissionDraft, setPermissionDraft] = useState(null)
  const [unreadableDrafts, setUnreadableDrafts] = useState([])
  const [unavailableDrafts, setUnavailableDrafts] = useState([])
  const [skippedDraftNotice, setSkippedDraftNotice] = useState(false)
  const [draftSelectionMissing, setDraftSelectionMissing] = useState(false)
  const [failedDraftDoc, setFailedDraftDoc] = useState(null)
  const pendingDraftBackupRef = useRef(null)
  const skippedDraftNoticeRef = useRef(null)
  const recoveryActionsRef = useRef(null)
  const historyReadyRef = useRef(null)
  const savedRevisionRef = useRef(null)
  const getSavedRevision = useCallback(() => savedRevisionRef.current?.(), [])
  const documentFindRef = useRef(null)
  const revealDocumentMatch = useCallback(() => documentFindRef.current?.refreshSelection(), [])
  const startDocumentFind = useCallback(query => documentFindRef.current?.start(query), [])
  const [documentFindState, setDocumentFindState] = useState(EMPTY_DOCUMENT_FIND)
  const documentImagesRef = useRef(null)
  const [documentImagesState, setDocumentImagesState] = useState(EMPTY_DOCUMENT_IMAGES)
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    const host = editorHostRef.current
    const toolbarHost = toolbarHostRef.current
    if (!host || !toolbarHost) return undefined
    let active = true
    let backupSent = false
    let draftTitle = ''
    let draftReady = false
    setConnection('加载中')
    setTitle('')
    setTitleNotice(null)
    setSaveStatus('等待同步')
    setRecoveryDraft(null)
    setConflictCopy(null)
    setPermissionDraft(null)
    setUnreadableDrafts([])
    setUnavailableDrafts([])
    setSkippedDraftNotice(false)
    setDraftSelectionMissing(false)
    setFailedDraftDoc(null)
    setUsers([])
    setError('')
    setEditCapacityNotice('')
    setImageIssue(null)
    setLoadErrorCode(null)
    setPermission(0)
    setIsOwner(false)
    setDocumentFindState(EMPTY_DOCUMENT_FIND)
    setDocumentImagesState(EMPTY_DOCUMENT_IMAGES)

    if (!Number.isSafeInteger(docId) || docId <= 0) {
      setConnection('地址无效')
      setSaveStatus('未打开文档')
      setError('文档地址无效，请从文档列表重新打开')
      return undefined
    }
    if (!pageSession.current()) {
      setConnection('登录已变化')
      setSaveStatus('未打开文档')
      setError('页面原账号已变化，请重新登录原账号后继续；原草稿保持。')
      return undefined
    }

    const imageInput = document.createElement('input')
    imageInput.type = 'file'
    imageInput.accept = IMAGE_ACCEPT
    imageInput.hidden = true

    registerPrivateImageBlot(Quill)
    const quill = new Quill(host, {
      bounds: host,
      formats: DOCUMENT_FORMATS,
      theme: 'snow',
      placeholder: '正在加载文档…',
      modules: {
        history: { userOnly: true },
        keyboard: { bindings: { editDocumentLink: editDocumentLinkShortcut } },
        uploader: {
          mimetypes: IMAGE_ACCEPT.split(','),
          handler: (range, files) => { void uploadImageFiles(range, files) },
        },
        toolbar: {
          container: [
            ['undo', 'redo'],
            [{ header: [1, 2, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ list: 'ordered' }, { list: 'bullet' }],
            ['blockquote', 'code-block', 'link', 'image'],
            ['clean'],
          ],
          handlers: {
            undo: function () { if (this.quill.isEnabled()) this.quill.getModule('history').undo() },
            redo: function () { if (this.quill.isEnabled()) this.quill.getModule('history').redo() },
            image: () => {
              if (!canEdit || !connected || !synced || uploading) {
                setError(uploading ? '请等待当前图片上传完成' : '文档尚未就绪，暂时不能插入图片')
                return
              }
              imageInsertIndex = quill.getSelection(true)?.index ?? Math.max(0, quill.getLength() - 1)
              imageInput.click()
            },
          },
        },
      },
    })
    host.appendChild(imageInput)
    const toolbar = quill.getModule('toolbar').container
    toolbarHost.appendChild(toolbar)
    quill.enable(false)
    const updateToolbar = configureEditorToolbar(quill)
    updateToolbar()
    const linkEditor = configureLinkEditor(quill, visibleTextTop)
    let capacityNoticeShown = false
    const showCapacityNotice = notice => {
      capacityNoticeShown = true
      setEditCapacityNotice(notice)
    }
    quill.clipboard.addMatcher('A', normalizePastedLinks)
    configureClipboardImages(quill, {
      uploadFiles: (...args) => uploadImageFiles(...args), notify: setError, notifyCapacity: showCapacityNotice,
    })
    quill.root.setAttribute('role', 'textbox')
    quill.root.setAttribute('aria-label', '文档正文')
    quill.root.setAttribute('aria-multiline', 'true')
    quill.root.setAttribute('aria-readonly', 'true')
    const setPlaceholder = value => {
      quill.root.dataset.placeholder = value
      quill.root.setAttribute('aria-placeholder', value)
    }
    setPlaceholder('正在加载文档…')
    quillRef.current = quill
    const disposePrivateImages = loadPrivateImages(quill.root, request, issue => {
      if (active && pageSession.current()) setImageIssue(issue)
    })
    const cursorLayer = new RemoteCursorLayer(quill)
    const Delta = Quill.import('delta')
    const token = pageSession.identity.token
    const sessionCheckController = new AbortController()
    const username = pageSession.identity.account
    const draftPrefix = username ? `copage-draft:v1:${encodeURIComponent(username)}:${docId}:` : null
    const tabKey = `copage-tab-client:${docId}`
    // 从清单打开时，清理已同步内容不能碰到本标签原有的另一份草稿。
    const clientId = draftSelection ? createClientId() : sessionStorage.getItem(tabKey) || createClientId()
    sessionStorage.setItem(tabKey, clientId)
    const skippedDrafts = createSkippedDraftNotice({ storage: localStorage, eventTarget: window,
      onChange: visible => { if (active) setSkippedDraftNotice(visible) } })
    skippedDraftNoticeRef.current = skippedDrafts
    let composing = false
    let compositionDirty = false
    let compositionBase = null
    let lastSaveStatus = '等待同步'
    let canEdit = false
    let connected = false
    let synced = false
    let uploading = false
    let imageInsertIndex = null
    let pendingImage = null
    let resumeImageAfterComposition = null
    let documentFind = null
    let imageDescriptions = null
    let uploadController = null
    let titleController = null
    const refreshTitle = async (retry = false) => {
      // 手动重试复用在途请求，协作改名或重连仍需读取最新标题。
      if (!active || !pageSession.current() || (retry && titleController)) return
      titleController?.abort()
      const controller = new AbortController()
      titleController = controller
      setTitleNotice(previous => previous && 'retrying')
      try {
        const response = await request.get('/doc/' + docId + '/metadata', { signal: controller.signal })
        if (!active || controller.signal.aborted) return
        draftTitle = parseDocumentRenameReply(response, docId).title
        setTitle(draftTitle)
        setTitleNotice(null)
      } catch {
        if (active && !controller.signal.aborted) setTitleNotice('failed')
      } finally {
        if (titleController === controller) titleController = null
      }
    }
    refreshTitleRef.current = refreshTitle
    const updateSaveStatus = () => {
      if (!active) return
      const pending = client.hasUnconfirmedChanges()
      documentFind?.refreshStatus()
      imageDescriptions?.refreshStatus()
      const status = recoveryActionsRef.current ? '等待恢复本地草稿'
        : client.state === 'blocked' ? (pending ? '有修改尚未确认' : '当前内容已保留')
        : !connected || !synced ? (pending ? '有修改尚未同步' : '等待同步')
        : uploading ? '正在上传图片'
        : composing ? '正在输入'
        : pending ? '正在保存…'
        : canEdit ? '所有修改已保存' : '内容已同步'
      if (status !== lastSaveStatus) {
        lastSaveStatus = status
        setSaveStatus(status)
      }
    }
    const updateEditable = () => {
      const editable = canEdit && connected && synced
      quill.enable(editable)
      quill.root.setAttribute('aria-readonly', String(!editable))
      setPlaceholder(editable ? '开始协同编辑…' : canEdit ? '暂无正文' : '正文当前只读')
      documentFind?.refreshStatus()
      imageDescriptions?.refreshStatus()
      updateToolbar()
    }
    let cursorSendTimer = null
    let lastSentCursor = null

    const sendCursor = (force = false) => {
      if (!active || !connected || !synced) return
      const selection = quill.hasFocus() ? quill.getSelection() : null
      const next = {
        type: 'cursor', docId,
        index: selection?.index ?? 0,
        length: selection?.length ?? 0,
        visible: Boolean(selection),
      }
      if (!force && lastSentCursor && next.index === lastSentCursor.index &&
          next.length === lastSentCursor.length && next.visible === lastSentCursor.visible) return
      if (socket.send(next)) lastSentCursor = next
    }
    const scheduleCursor = () => {
      if (cursorSendTimer !== null) return
      cursorSendTimer = window.setTimeout(() => {
        cursorSendTimer = null
        sendCursor()
      }, 50)
    }
    const hideCursor = () => {
      if (cursorSendTimer !== null) window.clearTimeout(cursorSendTimer)
      cursorSendTimer = null
      if (connected && lastSentCursor?.visible) {
        socket.send({ type: 'cursor', docId, index: 0, length: 0, visible: false })
      }
      lastSentCursor = null
    }

    const resumeImageInsertion = () => {
      const resume = resumeImageAfterComposition
      resumeImageAfterComposition = null
      resume?.()
    }
    const abortImageUpload = () => {
      uploadController?.abort()
      imageInsertIndex = null
      pendingImage = null
      resumeImageInsertion()
    }

    const uploadImageFiles = async (range, files, operation = null, notice = '') => {
      if (!files.length) return
      const validationError = files.length > 10 ? '一次最多上传10张图片，请分批添加'
        : files.map(imageValidationError).find(Boolean)
      if (validationError) {
        imageInsertIndex = null
        setError(validationError)
        return
      }
      if (!active || !canEdit || !connected || !synced || uploading) {
        imageInsertIndex = null
        setError('文档尚未就绪，暂时不能插入图片')
        return
      }
      uploading = true
      pendingImage = { operation: operation ?? createImageInsertion(range, files.length, Delta), followCaret: quill.hasFocus() }
      updateSaveStatus()
      const controller = new AbortController()
      uploadController = controller
      try {
        const urls = []
        for (const file of files) urls.push(await uploadEditorImage(request, file, controller.signal))
        if (composing && !controller.signal.aborted) await new Promise(resolve => { resumeImageAfterComposition = resolve })
        if (!active || controller.signal.aborted) return
        if (!pendingImage || !canEdit || !connected || !synced) {
          setError('上传期间协同连接中断，请重连后重新选择图片')
          return
        }
        const { delta, insertionEnd } = finishImageInsertion(pendingImage.operation, urls, Delta)
        const capacityError = clipboardPasteError(delta, quill.getContents())
        if (capacityError) { setError(capacityError); return }
        const followCaret = pendingImage.followCaret && quill.hasFocus()
        pendingImage = null
        imageInsertIndex = null
        updatePreservingControlFocus(() => quill.updateContents(delta, 'user'), true)
        if (followCaret) quill.setSelection(insertionEnd, 0, 'silent')
        setError(notice)
      } catch (uploadError) {
        if (active && !controller.signal.aborted) setError(requestFailureMessage(uploadError, '图片上传失败'))
      } finally {
        uploading = false
        updateSaveStatus()
        uploadController = null
        imageInsertIndex = null
        pendingImage = null
      }
    }
    const onImageChange = async () => {
      const file = imageInput.files?.[0]
      imageInput.value = ''
      if (!file) { imageInsertIndex = null; return }
      const index = imageInsertIndex ?? Math.max(0, quill.getLength() - 1)
      await uploadImageFiles({ index, length: 0 }, [file])
    }
    const onImageCancel = () => { imageInsertIndex = null }
    imageInput.addEventListener('change', onImageChange)
    imageInput.addEventListener('cancel', onImageCancel)

    const updatePreservingControlFocus = (update, preserveOtherControls = false) => {
      const control = quill.root.ownerDocument.activeElement
      const inFind = control?.closest('[data-document-find-panel]')
      const preserve = inFind || (preserveOtherControls && !quill.hasFocus())
      // Quill 可能借用失焦后的正文选区，清掉残留选区才能让当前控件继续输入。
      if (preserve) {
        const selection = quill.root.ownerDocument.getSelection()
        if (selection?.rangeCount && quill.root.contains(selection.getRangeAt(0).startContainer)) selection.removeAllRanges()
      }
      update()
      if (preserve && control?.isConnected) {
        if (quill.root.ownerDocument.activeElement !== control) control.focus({ preventScroll: true })
        // 同步复核选区不代表用户重新选择了命中。
        if (inFind) documentFind?.refreshSelection({ followImages: false })
      }
    }
    const client = new CollabClient({
      docId,
      clientId,
      Delta,
      onSync: (content) => {
        if (!active || !connected) return
        abortImageUpload()
        cursorLayer.clear()
        lastSentCursor = null
        // 仅应用服务端差异，避免重连全文替换抹掉本标签的撤销记录。
        if (content) updatePreservingControlFocus(() => quill.updateContents(quill.getContents().diff(content), 'api'))
        if (composing) compositionBase = quill.getContents()
      },
      onRemote: (operation) => {
        if (!active) return
        // Quill 会按实际应用的改动移动选区两端，沿用旧长度会误选相邻正文。
        updatePreservingControlFocus(() => quill.updateContents(operation, 'api'))
        if (composing) compositionBase = quill.getContents()
      },
      onUsers: (onlineUsers) => {
        setUsers(onlineUsers)
        if (lastSentCursor?.visible) sendCursor(true)
      },
      onCursor: (cursor) => cursorLayer.update(cursor),
      onError: setError,
      onState: (state) => {
        if (!active) return
        if (state !== 'ready') {
          hideCursor()
          cursorLayer.clear()
        }
        synced = state === 'ready'
        if (state === 'blocked' && client.suggestionConflict) {
          drafts.schedule()
          const stored = drafts.flush()
          const index = quill.getSelection()?.index ?? client.pending?.delta.ops[0]?.retain ?? 0
          setConflictCopy({ live: true, stored, index })
        }
        if (!synced) abortImageUpload()
        updateEditable()
        setConnection(collabConnectionLabel(state, client.hasUnconfirmedChanges()))
        updateSaveStatus()
        if (state === 'ready') {
          refreshTitle()
          setError('')
          scheduleCursor()
        }
      },
    })

    const deliverMessage = (message) => {
      if (!active) return
      if (message.type === 'metadata' && message.docId === docId) { refreshTitle(); return }
      // 撤权必须立即生效；先把尚未结束的组合输入收进本地草稿。
      flushComposition()
      const { pending, buffer } = client
      let permission
      if (message.docId === docId && [0, 1, 2].includes(message.permission)) {
        permission = message.permission
        if (permission < 2 && client.hasUnconfirmedChanges()) {
          const backup = createDraftBackup({ docId, username, title: draftTitle, content: quill.getContents() })
          setPermissionDraft(current => current ?? backup)
        }
        setPermission(permission)
        canEdit = permission === 2
        if (!canEdit) abortImageUpload()
        updateEditable()
        client.receive({ type: 'permission', docId, permission })
        if (permission === 0) {
          drafts.flush()
          updateSaveStatus()
          socket.close()
          return
        }
      }
      client.receive(message)
      const draftChanged = pending !== client.pending || buffer !== client.buffer
      if (draftChanged) drafts.schedule()
      if (permission === 1 || client.state === 'blocked' || (draftChanged && !client.hasUnconfirmedChanges())) drafts.flush()
      if (draftChanged || permission !== undefined) updateSaveStatus()
    }
    const compositionInbox = createCompositionInbox({
      isComposing: () => composing,
      deliver: deliverMessage,
      resync: () => client.join(),
    })
    const socket = new CollabSocket({
      token,
      isCurrent: () => active && pageSession.current(),
      onIdentityChanged: () => queueMicrotask(() => { if (active) onSessionChanged() }),
      onOpen: () => {
        if (!active) return
        connected = true
        synced = false
        updateEditable()
        setConnection('同步中')
        client.join()
      },
      onMessage: (message) => {
        if (active) compositionInbox.receive(message)
      },
      onClose: () => {
        if (!active) return
        hideCursor()
        cursorLayer.clear()
        abortImageUpload()
        flushComposition()
        composing = false
        cursorLayer.setWriting(false)
        compositionBase = null
        compositionInbox.clear()
        connected = false
        synced = false
        updateEditable()
        client.disconnect()
        drafts.flush()
        checkReconnectSession()
      },
      onError: setError,
    })
    const checkReconnectSession = createReconnectSessionCheck({
      isCurrent: () => active && pageSession.current(),
      getStatus: async () => {
        const origin = (import.meta.env.VITE_BACKEND_HTTP_ORIGIN ?? '').replace(/\/$/, '')
        const response = await fetch(`${origin}/api/doc/${docId}/metadata`, {
          headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
          signal: AbortSignal.any([sessionCheckController.signal, AbortSignal.timeout(5000)]),
        })
        await response.body?.cancel()
        return response.status
      },
      onExpired: () => {
        flushComposition()
        if (!drafts.flush()) preserveFailedDraft()
        socket.close()
        expireSession(localStorage, token,
          detail => window.dispatchEvent(new CustomEvent('copage-auth-expired', { detail })))
      },
    })
    client.attachSocket(socket)
    historyReadyRef.current = () => connected && synced && canEdit && !uploading
      && !composing && !client.hasUnconfirmedChanges()
    savedRevisionRef.current = () => connected && synced && !uploading
      && !composing && !client.hasUnconfirmedChanges() ? client.revision : undefined
    const draftChannel = draftPrefix && typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(`copage-draft-owner:${draftPrefix}`) : null
    draftChannel?.addEventListener('message', (event) => {
      if (!active || event.data?.type !== 'probe' || event.data.clientId !== client.clientId) return
      draftChannel.postMessage({ type: 'active', requestId: event.data.requestId })
    })

    const isDraftOwnerActive = (ownerClientId) => new Promise((resolve) => {
      if (!draftChannel) {
        resolve(false)
        return
      }
      const requestId = createClientId()
      const finish = (found) => {
        clearTimeout(timer)
        draftChannel.removeEventListener('message', onMessage)
        resolve(found)
      }
      const onMessage = (event) => {
        if (event.data?.type === 'active' && event.data.requestId === requestId) finish(true)
      }
      const timer = setTimeout(() => finish(false), 500)
      draftChannel.addEventListener('message', onMessage)
      draftChannel.postMessage({ type: 'probe', requestId, clientId: ownerClientId })
    })

    const drafts = createDraftPersistence(() => {
      // 初始读取/草稿归属探测尚未完成时，空客户端不拥有旧草稿。
      // 加载失败、离开或重试都不得用“没有 pending”清除原数据。
      if (!draftReady || recoveryActionsRef.current) return true
      if (!draftPrefix) return !client.hasUnconfirmedChanges()
      const key = draftPrefix + client.clientId
      try {
        const draft = client.hasUnconfirmedChanges() ? client.exportDraft(quill.getContents(), { copy: false }) : null
        if (draft) localStorage.setItem(key, JSON.stringify({ ...draft, documentTitle: draftTitle || undefined }))
        else localStorage.removeItem(key)
        setFailedDraftDoc(null)
        return true
      } catch {
        const pending = client.hasUnconfirmedChanges()
        setFailedDraftDoc(pending ? docId : null)
        if (!pending) setError('本地草稿记录暂未清理')
        return false
      }
    })
    const snapshotPendingDraft = () => client.hasUnconfirmedChanges()
      ? createDraftBackup({ docId, username, title: draftTitle, content: quill.getContents() })
      : null
    pendingDraftBackupRef.current = () => active && pageSession.current() ? snapshotPendingDraft() : null
    const preserveFailedDraft = () => {
      if (backupSent) return
      const backup = snapshotPendingDraft()
      if (!backup) return
      backupSent = true
      window.dispatchEvent(new CustomEvent('copage-draft-backup', {
        detail: { backup, canResume: pageSession.current },
      }))
    }
    const findDrafts = () => {
      if (!draftPrefix) return []
      const { drafts, unreadable } = readDraftRecords({ storage: localStorage, prefix: draftPrefix, docId, Delta })
      setUnreadableDrafts(unreadable)
      if (unreadable.some(record => record.key === draftPrefix + client.clientId)) {
        // 当前标签复用了无法识别的旧槽位；换用新 ID，后续 ack 不能删除旧记录。
        client.clientId = createClientId()
        sessionStorage.setItem(tabKey, client.clientId)
      }
      return recoveryCandidates(drafts, draftPrefix + clientId, draftSelection)
    }
    const unchanged = ({ key, draft }) => {
      const raw = localStorage.getItem(key)
      try { return JSON.stringify(JSON.parse(raw)) === JSON.stringify(draft) }
      catch { return false }
    }
    const startSocket = () => {
      if (token) {
        setConnection('正在连接')
        socket.connect()
      } else {
        setConnection('未登录')
        setError('请先登录后再使用实时协同')
      }
    }

    const submit = (delta) => {
      if (!delta.ops?.length) return
      client.submit(delta)
      drafts.schedule()
      updateSaveStatus()
    }
    const editCapacityGuard = createEditCapacityGuard(quill, showCapacityNotice, updateToolbar)
    const onTextChange = (delta, old, source) => {
      if (!editCapacityGuard.accept(delta, old, source)) { updateToolbar(); return }
      if (source === 'user' && !composing) cursorLayer.noteLocalEdit()
      updateToolbar()
      linkEditor.transform(delta)
      if (pendingImage) {
        pendingImage.operation = delta.transform(pendingImage.operation, true)
        if (source === 'user') pendingImage.followCaret = false
      }
      if (imageInsertIndex !== null) imageInsertIndex = delta.transformPosition(imageInsertIndex, true)
      cursorLayer.transform(delta)
      documentFind?.changed(delta)
      imageDescriptions?.changed(delta)
      if (source !== 'user') return
      if (capacityNoticeShown) {
        capacityNoticeShown = false
        setEditCapacityNotice('')
      }
      scheduleCursor()
      if (composing) {
        compositionDirty = true
        return
      }
      submit(delta)
    }
    const onCompositionStart = () => {
      compositionBase = quill.getContents()
      composing = true
      cursorLayer.setWriting(true)
      if (pendingImage) pendingImage.followCaret = false
      updateSaveStatus()
    }
    const flushComposition = () => {
      if (composing) {
        // Quill 延迟到 compositionend 微任务才结束 batch。断线/撤权/离开
        // 页面时须先收集 DOM 中的输入，不能只读取尚未更新的 Delta。
        // Quill 2 的格式光标在 COMPOSITION_END 才把暂存文字移回正文。
        if (quill.composition.isComposing) quill.composition.handleCompositionEnd()
        else quill.scroll.batchEnd()
        quill.update('user')
      }
      if (!compositionDirty) return
      compositionDirty = false
      const content = quill.getContents()
      const change = compositionBase.diff(content)
      compositionBase = content
      submit(change)
    }
    const onCompositionEnd = () => {
      // Quill 先结束自己的 batch，再提交本地输入和按序处理远端消息。
      queueMicrotask(() => {
        if (!active) return
        flushComposition()
        if (composing) cursorLayer.noteLocalEdit()
        composing = false
        compositionBase = null
        compositionInbox.drain()
        updateSaveStatus()
        resumeImageInsertion()
      })
    }
    const onSelectionChange = (range, _old, source) => {
      if (pendingImage && (source === 'user' || !range)) pendingImage.followCaret = false
      if (source === 'user' || range === null) scheduleCursor()
    }
    const renderRemoteCursors = () => cursorLayer.render()
    const onSessionChanged = () => {
      if (!active || pageSession.current()) return
      // 关闭发送通道后再收集组合输入，保存在捕获的原账号草稿中。
      socket.close()
      abortImageUpload()
      disposePrivateImages()
      setImageIssue(null)
      flushComposition()
      const draftPersisted = drafts.flush()
      if (!draftPersisted) preserveFailedDraft()
      connected = false
      synced = false
      client.disconnect()
      composing = false
      cursorLayer.setWriting(false)
      compositionBase = null
      compositionInbox.clear()
      updateEditable()
      setConnection('登录已变化')
      setTitleNotice(null)
      setPermissionDraft(null)
      if (draftPersisted) setError('登录状态已变化，编辑已暂停；原账号未确认的内容保留在本机，请重新登录原账号核对。')
      titleController?.abort()
      sessionCheckController.abort()
      skippedDrafts.dispose()
      skippedDraftNoticeRef.current = null
      setSkippedDraftNotice(false)
      drafts.dispose()
      active = false
    }
    const onBeforeUnload = (event) => {
      flushComposition()
      drafts.flush()
      if (!client.hasUnconfirmedChanges() && !compositionDirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    const onPageHide = () => {
      if (!active) return
      flushComposition()
      drafts.flush()
    }
    const onVisibilityChange = () => {
      if (active && document.visibilityState === 'hidden') drafts.flush()
    }

    documentFind = createDocumentFind(quill, {
      Delta,
      canReplace: () => active && canEdit && connected && synced && !uploading
        && !composing && !client.hasUnconfirmedChanges() && !recoveryActionsRef.current,
      onState: state => { if (active) setDocumentFindState(state) },
    })
    documentFindRef.current = documentFind
    imageDescriptions = createDocumentImages(quill, {
      Delta,
      canEdit: () => active && canEdit && connected && synced && !uploading && !composing
        && !client.hasUnconfirmedChanges() && !recoveryActionsRef.current,
      onState: state => { if (active) setDocumentImagesState(state) },
    })
    documentImagesRef.current = imageDescriptions
    quill.on('text-change', onTextChange)
    quill.on('selection-change', onSelectionChange)
    quill.root.addEventListener('compositionstart', onCompositionStart)
    quill.root.addEventListener('compositionend', onCompositionEnd)
    quill.root.addEventListener('scroll', renderRemoteCursors)
    window.addEventListener('resize', renderRemoteCursors)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('copage-auth-changed', onSessionChanged)
    const cursorKeepaliveTimer = window.setInterval(() => {
      cursorLayer.expire()
      if (lastSentCursor?.visible) sendCursor(true)
    }, 20_000)

    request.get('/doc/' + docId, { signal: sessionCheckController.signal })
      .then(async (response) => {
        if (!active) return
        const doc = response.data
        draftTitle = doc.title
        setTitle(doc.title)
        setPermission(doc.permission)
        setIsOwner(doc.isOwner === true)
        canEdit = doc.permission === 2
        quill.setContents(new Delta(doc.content), 'api')
        updateEditable()
        let stored = null
        const candidates = findDrafts()
        if (draftSelection && !candidates.length) setDraftSelectionMissing(true)
        for (const candidate of candidates) {
          const ownerActive = await isDraftOwnerActive(candidate.draft.clientId)
          if (!active) return
          if (ownerActive) {
            skippedDrafts.track(candidate.key)
            if (candidate.draft.clientId === client.clientId) {
              client.clientId = createClientId()
              sessionStorage.setItem(tabKey, client.clientId)
            }
          } else if (candidate.draft.suggestionConflict && !draftSelection) {
            // Keep the original queue under its own key. A fresh join must never replay or clear it.
            if (candidate.draft.clientId === client.clientId) {
              client.clientId = createClientId()
              sessionStorage.setItem(tabKey, client.clientId)
            }
            const backup = createDraftBackup({ docId, username, title: draftTitle, content: candidate.draft.content })
            backup.savedAt = candidate.draft.savedAt
            setConflictCopy(previous => previous ?? { backup, live: false })
          } else if (draftSelection && !unchanged(candidate)) {
            setDraftSelectionMissing(true)
          } else {
            stored = candidate
            break
          }
        }
        if (!active) return
        if (stored) {
          setConnection('等待恢复选择')
          lastSaveStatus = '等待恢复本地草稿'
          setSaveStatus(lastSaveStatus)
          setRecoveryDraft({ ...createDraftBackup({ docId, username, title: draftTitle, content: stored.draft.content }),
            savedAt: stored.draft.savedAt, ordinal: draftSelection?.ordinal, suggestionConflict: stored.draft.suggestionConflict })
          const confirmCurrent = async action => {
            const ownerActive = await isDraftOwnerActive(stored.draft.clientId)
            if (!active || !pageSession.current()) throw new Error('登录状态已变化。请用原账号重新打开文档。')
            if (ownerActive) throw new Error('另一标签正在使用这份草稿。请先回到该标签处理。')
            let current
            try { current = unchanged(stored) }
            catch { throw new Error('无法核对这份本地草稿。请重新打开文档后重试。') }
            if (!current) throw new Error('这份本地草稿已变化。请重新打开文档，核对最新内容。')
            action()
          }
          recoveryActionsRef.current = {
            recover: () => confirmCurrent(() => {
              if (!canEdit) throw new Error('当前已无编辑权限，草稿仍保存在此浏览器中')
              try {
                const content = client.restoreDraft(stored.draft)
                quill.setContents(content, 'api')
                sessionStorage.setItem(tabKey, client.clientId)
                setRecoveryDraft(null)
                recoveryActionsRef.current = null
                draftReady = true
                drafts.schedule()
                drafts.flush()
                startSocket()
              } catch {
                throw new Error('草稿无法自动恢复，请先下载副本。')
              }
            }),
            discard: () => confirmCurrent(() => {
              try { localStorage.removeItem(stored.key) }
              catch { throw new Error('浏览器未能删除这份草稿。请稍后重试。') }
              setRecoveryDraft(null)
              recoveryActionsRef.current = null
              draftReady = true
              startSocket()
            }),
          }
        } else {
          client.noteLoadedSnapshot(doc.revision)
          draftReady = true
          startSocket()
        }
      })
      .catch((loadError) => {
        if (!active) return
        const failureMessage = loadError?.code === 403
          ? '请让分享者为当前账号授权这篇文档，然后重试。'
          : loadError?.code === 404
            ? '请检查链接是否完整。文档可能已被删除，所有者可在回收站查看。'
            : requestFailureMessage(loadError, '文档加载失败')
        setLoadErrorCode(loadError?.code ?? null)
        setConnection('加载失败')
        lastSaveStatus = '未能加载文档'
        setSaveStatus(lastSaveStatus)
        setPlaceholder('正文尚未加载')
        setError(failureMessage)
        // 无权限、文档已删除或读取失败时，只提供当前账号的本地副本。
        // 不恢复操作、不取得服务端正文，也不启动协作连接。
        try {
          const { drafts, unreadable } = readDraftRecords({ storage: localStorage, prefix: draftPrefix, docId, Delta })
          setUnreadableDrafts(unreadable)
          setUnavailableDrafts(drafts.sort((a, b) => (b.draft.savedAt ?? 0) - (a.draft.savedAt ?? 0))
            .map(({ key, draft }) => ({ key, backup: { ...createDraftBackup({ docId, username, content: draft.content }),
              savedAt: draft.savedAt } })))
        } catch {
          setError(`${failureMessage}；本地草稿暂时无法读取，请不要清除浏览器存储`)
        }
      })

    return () => {
      skippedDrafts.dispose()
      skippedDraftNoticeRef.current = null
      onSessionChanged()
      hideCursor()
      flushComposition()
      if (!drafts.flush()) preserveFailedDraft()
      drafts.dispose()
      active = false
      compositionInbox.clear()
      sessionCheckController.abort()
      titleController?.abort()
      linkEditor.dispose()
      refreshTitleRef.current = null
      window.clearInterval(cursorKeepaliveTimer)
      quill.off('text-change', onTextChange)
      editCapacityGuard.dispose()
      quill.off('selection-change', onSelectionChange)
      quill.root.removeEventListener('compositionstart', onCompositionStart)
      quill.root.removeEventListener('compositionend', onCompositionEnd)
      quill.root.removeEventListener('scroll', renderRemoteCursors)
      window.removeEventListener('resize', renderRemoteCursors)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('copage-auth-changed', onSessionChanged)
      client.close()
      socket.close()
      abortImageUpload()
      imageInput.removeEventListener('change', onImageChange)
      imageInput.removeEventListener('cancel', onImageCancel)
      draftChannel?.close()
      cursorLayer.destroy()
      recoveryActionsRef.current = null
      historyReadyRef.current = null
      savedRevisionRef.current = null
      pendingDraftBackupRef.current = null
      documentFind?.dispose()
      documentFindRef.current = null
      imageDescriptions?.dispose()
      disposePrivateImages()
      documentImagesRef.current = null
      toolbar.remove()
      host.replaceChildren()
      quillRef.current = null
    }
  }, [docId, draftSelection, loadAttempt, pageSession, request, visibleTextTop])

  return {
    quillRef, editorHostRef, toolbarHostRef, connection, users, error, editCapacityNotice, imageIssue, loadErrorCode, title, permission, isOwner, recoveryDraft, permissionDraft, unreadableDrafts, unavailableDrafts, skippedDraftNotice, saveStatus, titleNotice,
    conflictCopy, draftSelectionMissing, dismissSkippedDraftNotice: () => skippedDraftNoticeRef.current?.dismiss(),
    refreshTitle: () => refreshTitleRef.current?.(),
    retryTitle: () => refreshTitleRef.current?.(true),
    retryLoad: () => { if (connection === '加载失败') setLoadAttempt(value => value + 1) },
    recoverDraft: () => recoveryActionsRef.current?.recover(),
    discardDraft: () => {
      if (!recoveryActionsRef.current) throw new Error('这份草稿已变化。请重新打开文档后核对。')
      return recoveryActionsRef.current.discard()
    },
    canRestoreHistory: () => Boolean(historyReadyRef.current?.()),
    canExportDocument: () => getSavedRevision() !== undefined,
    getSavedRevision,
    draftWriteFailed: failedDraftDoc === docId,
    getPendingDraftBackup: () => pendingDraftBackupRef.current?.(),
    documentFindState,
    documentImagesState,
    startDocumentImages: () => documentImagesRef.current?.start(),
    closeDocumentImages: () => documentImagesRef.current?.pause(),
    saveDocumentImageDescription: (...args) => documentImagesRef.current?.save(...args),
    revealDocumentMatch,
    startDocumentFind,
    closeDocumentFind: () => { documentFindRef.current?.pause() },
    queryDocument: (query, caseSensitive, selectMatches) => documentFindRef.current?.setQuery(query, caseSensitive, selectMatches),
    nextDocumentMatch: step => documentFindRef.current?.next(step),
    replaceDocumentMatch: (replacement, all, review) => documentFindRef.current?.replace(replacement, all, review),
    focusEditorAtHeading: heading => {
      const quill = quillRef.current
      if (!quill?.isEnabled() || !quill.root.contains(heading)) return false
      const line = Quill.find(heading)
      if (!line) return false
      quill.setSelection(quill.getIndex(line), 0, 'silent')
      return true
    },
    focusDocumentEditor: ({ onlyBlank = false, preventScroll = false } = {}) => {
      const quill = quillRef.current
      if (!onlyBlank || (quill?.isEnabled() && quill.getLength() === 1)) quill?.focus({ preventScroll })
    },
  }
}
