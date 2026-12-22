import Suggestions from '../components/Suggestions'
import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftOutlined, CloseOutlined, CloudOutlined, DownOutlined, EditOutlined, ExclamationCircleOutlined, FontSizeOutlined, LockOutlined, MoreOutlined, SearchOutlined, ShareAltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Dropdown, Layout, Modal, Popover, Space, Tag, Tooltip, Typography } from 'antd'
import { useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom'
import { createdDocumentState, documentHref, documentPassageQuery, documentReturn, documentReturnState, openPersonalTemplates } from '../navigation/documents'
import useQuillCollab from '../editor/useQuillCollab'
import useEditorStickyOffsets from '../editor/useEditorStickyOffsets'
import { EDITOR_FORMAT_TOOLBAR_ID } from '../editor/toolbar'
import { captureVisibleWritingRange, revealWritingCaret, revealWritingRangeAfterExpansion } from '../editor/formatViewport'
import CollaboratorModal from '../components/CollaboratorModal'
import LazyEditorTool from '../components/LazyEditorTool'
import RenameModal from '../components/RenameModal'
import ShareModal from '../components/ShareModal'
import { draftRecordsJson } from '../editor/draftRecords'
import { draftBackupJson, draftBackupText } from '../editor/draftBackup'
import { downloadTextFile } from '../editor/downloadTextFile'
import DraftBackupDownloads from '../components/DraftBackupDownloads'
import { EDITOR_TOOLS_POPUP } from '../components/dialogFocus'
import DraftRecoveryModal from '../components/DraftRecoveryModal'
import DocumentFindPanel from '../components/DocumentFindPanel'
import DocumentImagesModal from '../components/DocumentImagesModal'
import DocumentOutline from '../components/DocumentOutline'
import { findSectionHeading, readDocumentHeadings, sectionFingerprintFromHash, uniqueSectionHeadings } from '../editor/documentHeadings'
import useDocumentReadingPosition from '../editor/useDocumentReadingPosition'
import { followPendingImages } from '../editor/privateImages'
import EditorPresence from '../components/EditorPresence'
import LazyUserGuide from '../components/LazyUserGuide'
import PendingCopyHint from '../components/PendingCopyHint'
import { usePageSession } from '../auth/PageSessionContext'
import { UNTITLED_DOCUMENT_TITLE } from '../api/documentRename'
import '../styles/editor-workspace.css'

const HistoryDrawer = lazy(() => import('../components/HistoryDrawer'))
const ExportModal = lazy(() => import('../components/ExportModal'))
const PrintModal = lazy(() => import('../components/PrintModal'))
const CopyModal = lazy(() => import('../components/CopyModal'))
const SavePersonalTemplateModal = lazy(() => import('../components/SavePersonalTemplateModal'))

const CHAPTER_SCROLL_GAP = 10

export default function Editor() {
  const { message } = App.useApp()
  const pageSession = usePageSession()
  const { request } = pageSession
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const returnTarget = documentReturn(location.search)
  const sectionKey = sectionFingerprintFromHash(location.hash)
  const passageQuery = sectionKey ? '' : documentPassageQuery(location.search)
  const docId = Number(id)
  // 编辑器按文档路径挂载。处理完清单入口后清除导航标记，避免刷新时重放旧选择。
  const [draftSelection] = useState(() => location.state?.draftSelection)
  const topbarRef = useRef(null)
  const statusRef = useRef(null)
  const imageRetryFocused = useRef(false)
  const titleRetryFocused = useRef(false)
  const documentMain = useRef(null)
  const toolsButtonRef = useRef(null)
  const printShortcutTrigger = useRef(null)
  const shareButtonRef = useRef(null)
  const findButtonRef = useRef(null)
  const titleButtonRef = useRef(null)
  const permissionDraftButtonRef = useRef(null)
  const formatToggleRef = useRef(null)
  const formatControlsRef = useRef(null)
  const formatWritingRange = useRef(null)
  const handledWritingFocus = useRef(null)
  const handledPassage = useRef(null)
  const handledSection = useRef(null)
  const stopSectionFollow = useRef(null)
  useEditorStickyOffsets(topbarRef, statusRef)
  const [renameEntry, setRenameEntry] = useState(null)
  const [sharing, setSharing] = useState(false)
  const [managing, setManaging] = useState(null)
  const activeManagement = useRef(null)
  const managementScope = useRef(null)
  const [shareError, setShareError] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [printSource, setPrintSource] = useState(null)
  const [showCopy, setShowCopy] = useState(false)
  const [savingTemplate, setSavingTemplate] = useState(null)
  const [templateNotice, setTemplateNotice] = useState(null)
  const templateScope = useRef(null)
  const [showFind, setShowFind] = useState(false)
  const [showImages, setShowImages] = useState(false)
  const [outline, setOutline] = useState(null)
  const showOutline = outline?.docId === docId
  const [sectionResult, setSectionResult] = useState(null)
  const [showGuide, setShowGuide] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [expandedFormatDoc, setExpandedFormatDoc] = useState(null)
  const [titleOpen, setTitleOpen] = useState(false)
  const [findFocusEpoch, setFindFocusEpoch] = useState(0)
  const [draftDownloadNotice, setDraftDownloadNotice] = useState('')
  const [openedPermissionDraft, setOpenedPermissionDraft] = useState(null)
  const [browserOffline, setBrowserOffline] = useState(() => navigator.onLine === false)
  useEffect(() => {
    const update = () => setBrowserOffline(navigator.onLine === false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    update()
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const visibleTextTop = useCallback(() => {
    const main = documentMain.current
    const sticky = [topbarRef.current, statusRef.current,
      main?.querySelector('.editor-format-controls'), main?.querySelector('[data-document-find-panel]')]
    return Math.max(...sticky.map(element => element?.getBoundingClientRect().bottom ?? 0))
  }, [])
  const { quillRef, editorHostRef, toolbarHostRef, connection, users, error, editCapacityNotice, imageIssue, loadErrorCode, title, permission, isOwner,
    saveStatus, titleNotice, refreshTitle, retryTitle, retryLoad, recoveryDraft, permissionDraft, unreadableDrafts, unavailableDrafts, skippedDraftNotice, dismissSkippedDraftNotice, recoverDraft, discardDraft, canRestoreHistory, canExportDocument, getSavedRevision, documentFindState, startDocumentFind, closeDocumentFind, queryDocument, nextDocumentMatch, replaceDocumentMatch, focusDocumentEditor, revealDocumentMatch,
    documentImagesState, startDocumentImages, closeDocumentImages, saveDocumentImageDescription, focusEditorAtHeading,
    conflictCopy, draftWriteFailed, getPendingDraftBackup, draftSelectionMissing } = useQuillCollab(docId, draftSelection, visibleTextTop)
  useLayoutEffect(() => {
    if (!conflictCopy?.live) return
    const frame = requestAnimationFrame(() => {
      const editor = quillRef.current
      if (!editor) return
      const [line] = editor.getLine(Math.min(conflictCopy.index, editor.getLength() - 1))
      if (!line) return
      const bounds = line.domNode.getBoundingClientRect()
      if (bounds.top < visibleTextTop() || bounds.bottom > window.innerHeight) {
        line.domNode.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [conflictCopy, quillRef, visibleTextTop])
  const getHeadings = useCallback(() => readDocumentHeadings(editorHostRef.current?.querySelector('.ql-editor')), [editorHostRef])
  const scrollHeadingIntoView = useCallback(heading => {
    const main = documentMain.current
    if (!main?.contains(heading)) return false
    heading.scrollIntoView({ block: 'start', behavior: 'instant' })
    const overlap = visibleTextTop() + CHAPTER_SCROLL_GAP - heading.getBoundingClientRect().top
    if (overlap > 0) window.scrollBy({ top: -overlap, behavior: 'instant' })
    return true
  }, [visibleTextTop])
  useLayoutEffect(() => {
    if (showFind) revealDocumentMatch()
  }, [showFind, findFocusEpoch, revealDocumentMatch])
  const isConnected = connection === '已连接'
  useEffect(() => {
    if (!isConnected || !location.state?.draftSelection) return
    const state = { ...location.state }
    delete state.draftSelection
    navigate(location.pathname + location.search + location.hash, { replace: true, state })
  }, [isConnected, location, navigate])
  useLayoutEffect(() => {
    if (imageIssue || !imageRetryFocused.current) return
    imageRetryFocused.current = false
    if (document.activeElement === document.body && isConnected) focusDocumentEditor({ preventScroll: true })
  }, [imageIssue, isConnected, focusDocumentEditor])
  const titleRetrying = titleNotice === 'retrying'
  useLayoutEffect(() => {
    if (titleNotice || !titleRetryFocused.current) return
    titleRetryFocused.current = false
    if (document.activeElement === document.body && pageSession.current()) titleButtonRef.current?.focus({ preventScroll: true })
  }, [titleNotice, pageSession])
  const loadFailed = connection === '加载失败'
  const canLocateSharedSection = isConnected || (permission === 1 && connection !== '加载中' && !loadFailed)
  const canTrackPosition = !location.hash && !passageQuery
  const readingEntry = canTrackPosition && location.state?.resumeDocumentReading === docId
  const createdHere = canTrackPosition && (location.state?.createdDocumentId === docId ||
    location.state?.createdProjectDocument?.documentId === docId)
  useLayoutEffect(() => {
    // 进入正文时先丢弃列表的滚动距离。同步完成后再由续读逻辑核对版本和阅读意图。
    if (readingEntry && navigationType === 'PUSH') window.scrollTo({ top: 0, behavior: 'instant' })
  }, [location.key, navigationType, readingEntry])
  const rememberReadingPosition = useDocumentReadingPosition({
    // 新建时只记录离开位置。再次从列表打开才恢复，不干扰首次写作焦点。
    enabled: readingEntry || createdHere,
    restore: readingEntry,
    ready: isConnected && permission > 0 && !recoveryDraft &&
      saveStatus === (permission === 1 ? '内容已同步' : '所有修改已保存'),
    docId, routeKey: location.key, returnPath: returnTarget.path, session: pageSession,
    editorHostRef, visibleTextTop, getSavedRevision,
  })
  // 只读章节可能先于同步到达。复核同一章节时，继续等待图片，也保留读者已主动移开的选择。
  useLayoutEffect(() => () => {
    stopSectionFollow.current?.()
    stopSectionFollow.current = null
  }, [canLocateSharedSection, location.key, pageSession, permission, recoveryDraft, sectionKey])
  useEffect(() => {
    if (!sectionKey || !canLocateSharedSection || permission <= 0 || recoveryDraft) return undefined
    const previous = handledSection.current?.locationKey === location.key ? handledSection.current : null
    if (previous && (previous.synced || !isConnected)) return undefined
    let active = true
    async function locate() {
      const target = await findSectionHeading(getHeadings(), sectionKey).catch(() => null)
      if (!active || !pageSession.current()) return
      const current = target && uniqueSectionHeadings(getHeadings()).find(heading =>
        heading.element === target.element && heading.label === target.label)
      if (!current && !isConnected) return

      let label = current?.label ?? ''
      // After an early arrival, recheck the synchronized document without moving the reader again.
      if (current && !previous) {
        if (!scrollHeadingIntoView(current.element)) label = ''
        const activeElement = document.activeElement
        if (label && permission === 1 && (activeElement === document.body || activeElement === documentMain.current)) {
          focusReadingHeading(current.element)
        }
        const editor = current.element.closest('.ql-editor')
        if (label && editor) {
          stopSectionFollow.current = followPendingImages(editor, () => {
            const heading = current.element
            if (!pageSession.current() || !editor.contains(heading)) return false
            const rect = heading.getBoundingClientRect()
            if (rect.top >= visibleTextTop() && rect.bottom <= window.innerHeight) return true
            // 同步或协作可能已改名、替换标题，或新增了同名章节。
            if (!uniqueSectionHeadings(getHeadings()).some(item =>
              item.element === heading && item.label === label)) return false
            return scrollHeadingIntoView(heading)
          })
        }
      } else if (!current) {
        stopSectionFollow.current?.()
      }
      handledSection.current = { locationKey: location.key, synced: isConnected }
      setSectionResult({ locationKey: location.key, label })
    }
    locate()
    return () => { active = false }
  }, [canLocateSharedSection, getHeadings, isConnected, location.key, pageSession, permission, recoveryDraft, scrollHeadingIntoView, sectionKey, visibleTextTop])
  const visibleSectionResult = permission > 0 && sectionResult?.locationKey === location.key ? sectionResult : null
  const connectionText = browserOffline && ['正在连接', '正在重连', '同步中', '正在恢复编辑'].includes(connection)
    ? '已离线' : connection
  const visibleSaveStatus = permission === 1 ? '只读 · ' + saveStatus : saveStatus
  const awaitingDocument = permission === 0 && ['未连接', '加载中'].includes(connection)
  const writingFocusRequested = navigationType === 'PUSH' && location.state?.focusNewDocument === docId
  useEffect(() => {
    if (!writingFocusRequested || handledWritingFocus.current === location.key || !isConnected
        || permission !== 2 || recoveryDraft || !canExportDocument()) return
    handledWritingFocus.current = location.key
    if (document.activeElement === document.body) focusDocumentEditor({ onlyBlank: true })
  }, [writingFocusRequested, location.key, isConnected, permission, recoveryDraft, canExportDocument, focusDocumentEditor])
  const accessDenied = loadFailed && loadErrorCode === 403
  const deniedAccount = accessDenied && pageSession.current() ? pageSession.identity.account : null
  const loadFailureTitle = accessDenied ? '当前账号没有访问权限' : loadErrorCode === 404 ? '找不到这篇文档' : '文档加载失败'
  const formatExpanded = expandedFormatDoc === docId
  useLayoutEffect(() => {
    const target = formatWritingRange.current
    formatWritingRange.current = null
    if (formatExpanded) revealWritingRangeAfterExpansion(target, formatControlsRef.current)
  }, [formatExpanded])
  const renaming = renameEntry?.docId === docId ? renameEntry.source : null
  const canNameDocument = permission === 2 && title === UNTITLED_DOCUMENT_TITLE
  const currentPermissionDraft = permissionDraft?.docId === docId && pageSession.current() ? permissionDraft : null
  const showDraftWriteFailure = draftWriteFailed && pageSession.current()
  const showingPermissionDraft = currentPermissionDraft && openedPermissionDraft === currentPermissionDraft
  managementScope.current = { docId, isOwner, permission }
  templateScope.current = { docId, permission, routeKey: location.key }
  const templateResult = templateNotice && currentTemplateContext(templateNotice.context) ? templateNotice : null
  const templateUnconfirmed = templateResult?.type === 'warning'
  const displayTitle = title || '协同文档 #' + id
  const readingTools = [
    { key: 'outline', label: '文档目录' },
    { key: 'images', label: '图片说明' },
    { key: 'history', label: '历史版本' },
    ...(permission === 2 ? [{ key: 'rename', label: '重命名' }] : []),
  ]
  const outputTools = [
    { key: 'export', label: '导出文档' }, { key: 'print', label: '打印 / PDF' },
    { key: 'copy', label: '创建副本' },
    { key: 'template', label: '保存为个人模板', disabled: templateUnconfirmed },
  ]
  const tools = [
    ...(permission > 0 ? [
      { type: 'group', label: '阅读与编辑', children: readingTools },
      { type: 'group', label: '副本与输出', children: outputTools },
      { type: 'divider' },
    ] : []),
    ...(isOwner && permission === 2 ? [{ key: 'manage', label: '协作者管理' }] : []),
    { key: 'guide', label: '使用指南' },
  ]
  function selectTool({ key }) {
    setToolsOpen(false)
    if (key === 'images') { startDocumentImages(); setShowImages(true); return }
    if (key === 'manage') { openManagement(false); return }
    if (key === 'template') {
      if (!templateUnconfirmed) setSavingTemplate(templateContext())
      return
    }
    if (key === 'rename') { setRenameEntry({ docId, source: 'menu' }); return }
    if (key === 'print') { setPrintSource('menu'); return }
    if (key === 'outline') {
      // Include a heading just reached by the existing jump, allowing for scroll rounding.
      const readingLine = visibleTextTop() + CHAPTER_SCROLL_GAP + 2
      const current = getHeadings().findLast(({ element }) => {
        const bounds = element.getBoundingClientRect()
        return bounds.height > 0 && bounds.top <= readingLine
      })
      setOutline({ docId, currentHeading: current?.element })
      return
    }
    const actions = { history: setShowHistory, copy: setShowCopy,
      export: setShowExport, guide: setShowGuide }
    actions[key]?.(true)
  }
  function managementContext(fromShare) {
    const scope = managementScope.current
    if (!scope?.isOwner || scope.permission !== 2) return null
    try {
      const account = localStorage.getItem('collab-user'), token = localStorage.getItem('collab-token')
      return account && token ? { docId: scope.docId, account, token, service: request.defaults.baseURL, fromShare } : null
    } catch { return null }
  }
  function templateContext() {
    const scope = templateScope.current
    if (!scope || scope.permission <= 0) return null
    try {
      const account = localStorage.getItem('collab-user'), token = localStorage.getItem('collab-token')
      return account && token ? { id: scope.docId, title, routeKey: scope.routeKey, account, token, service: request.defaults.baseURL } : null
    } catch { return null }
  }
  function currentTemplateContext(context) {
    const current = templateContext()
    return Boolean(context && current && context.id === current.id && context.routeKey === current.routeKey &&
      context.account === current.account && context.token === current.token && context.service === current.service)
  }
  function currentManagement(context) {
    const current = managementContext(false)
    return Boolean(context && current && context.docId === current.docId && context.account === current.account &&
      context.token === current.token && context.service === current.service)
  }
  function changeManagement(context) {
    activeManagement.current = context
    setManaging(context)
  }
  function openManagement(fromShare) {
    const context = managementContext(fromShare)
    if (!context) {
      if (fromShare) setShareError('当前账号或权限暂时无法核对，请恢复登录信息后再设置协作者；分享链接仍可查看。')
      return
    }
    setShareError('')
    if (fromShare) setSharing(false)
    changeManagement(context)
  }
  function closeManagement(context) {
    if (activeManagement.current !== context) return
    const returnToShare = context?.fromShare && currentManagement(context)
    changeManagement(null)
    if (returnToShare) setSharing(true)
    else queueMicrotask(() => toolsButtonRef.current?.focus({ preventScroll: true }))
  }
  function closeShare() {
    setSharing(false)
    queueMicrotask(() => shareButtonRef.current?.focus({ preventScroll: true }))
  }
  function closeToolDialog(close) {
    close()
    queueMicrotask(() => toolsButtonRef.current?.focus({ preventScroll: true }))
  }
  const closeHistory = () => closeToolDialog(() => setShowHistory(false))
  const closeExport = () => closeToolDialog(() => setShowExport(false))
  const closeCopy = () => closeToolDialog(() => setShowCopy(false))
  const closeTemplate = () => closeToolDialog(() => setSavingTemplate(null))
  const printTrigger = printSource === 'menu' ? toolsButtonRef : printShortcutTrigger
  function closePrint() {
    if (printSource === 'menu') {
      closeToolDialog(() => setPrintSource(null))
      return
    }
    const trigger = printShortcutTrigger.current
    printShortcutTrigger.current = null
    setPrintSource(null)
    queueMicrotask(() => {
      if (!trigger?.isConnected || trigger === document.body) {
        toolsButtonRef.current?.focus({ preventScroll: true })
        return
      }
      if (trigger.isContentEditable && editorHostRef.current?.contains(trigger)) {
        focusDocumentEditor({ preventScroll: true })
      } else trigger.focus({ preventScroll: true })
    })
  }
  function closeRename() {
    const trigger = renaming === 'title' ? titleButtonRef : toolsButtonRef
    setRenameEntry(null)
    queueMicrotask(() => trigger.current?.focus({ preventScroll: true }))
  }
  function returnToSource() {
    rememberReadingPosition()
    navigate(returnTarget.path, {
      state: documentReturnState(docId, Boolean(passageQuery), returnTarget.path, location.state),
    })
  }
  function retryOpeningDocument() {
    documentMain.current?.focus({ preventScroll: true })
    retryLoad()
  }
  function closeOutline() {
    setOutline(null)
    requestAnimationFrame(() => toolsButtonRef.current?.focus({ preventScroll: true }))
  }
  function jumpToHeading(heading) {
    setOutline(null)
    requestAnimationFrame(() => {
      const main = documentMain.current
      if (!main || !pageSession.current()) return
      if (!main.contains(heading)) {
        message.info('此章节已变更，可重新打开目录查看。')
        toolsButtonRef.current?.focus({ preventScroll: true })
        return
      }
      if (!focusEditorAtHeading(heading)) focusReadingHeading(heading)
      scrollHeadingIntoView(heading)
    })
  }
  function closeFormatOnEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !formatExpanded) return
    const toggle = formatToggleRef.current
    // 段落样式选项和链接浮层优先处理自己的 Escape。
    if (!toggle?.getClientRects().length || event.target.closest('.ql-picker.ql-expanded, .ql-tooltip')) return

    event.preventDefault()
    event.stopPropagation()
    if (toolbarHostRef.current?.contains(event.target)) toggle.focus({ preventScroll: true })
    setExpandedFormatDoc(null)
  }
  function toggleFormatTools() {
    if (!formatExpanded) {
      const editor = editorHostRef.current?.querySelector('.ql-editor')
      formatWritingRange.current = captureVisibleWritingRange(editor, formatControlsRef.current)
    }
    setExpandedFormatDoc(formatExpanded ? null : docId)
  }
  useEffect(() => { setToolsOpen(false); setTitleOpen(false) }, [docId, permission])
  useEffect(() => { changeManagement(null); setSharing(false); setShareError(''); setShowImages(false) }, [docId])
  useEffect(() => { setSavingTemplate(null); setTemplateNotice(null) }, [docId, location.key])
  useEffect(() => {
    const close = event => {
      if (event.type === 'storage' && event.key !== null && !['collab-user', 'collab-token'].includes(event.key)) return
      changeManagement(null); setSharing(false); setShareError('')
      setSavingTemplate(null); setTemplateNotice(null)
      setShowImages(false)
    }
    window.addEventListener('storage', close)
    window.addEventListener('copage-auth-changed', close)
    return () => { window.removeEventListener('storage', close); window.removeEventListener('copage-auth-changed', close) }
  }, [])
  useEffect(() => {
    if (!isOwner || permission !== 2) changeManagement(null)
  }, [isOwner, permission])
  useEffect(() => {
    if (permission <= 0) { setShowHistory(false); setShowCopy(false); setSharing(false); setSavingTemplate(null); setTemplateNotice(null); setShowImages(false); setOutline(null) }
    if (permission !== 2) setRenameEntry(null)
  }, [permission])
  useEffect(() => {
    document.title = permission > 0 && title ? `${title} · CoPage` : '文档 · CoPage'
  }, [title, permission])
  useEffect(() => setDraftDownloadNotice(''), [docId])
  const openFind = useCallback(initialQuery => {
    setToolsOpen(false)
    startDocumentFind(initialQuery)
    setShowFind(true)
    setFindFocusEpoch(value => value + 1)
  }, [startDocumentFind])
  useEffect(() => {
    if (!passageQuery || handledPassage.current === location.key || !isConnected || permission <= 0 || recoveryDraft || !pageSession.current()) return
    handledPassage.current = location.key
    if (!showFind) openFind(passageQuery)
  }, [isConnected, location.key, openFind, pageSession, passageQuery, permission, recoveryDraft, showFind])
  function closeFind() {
    closeDocumentFind()
    setShowFind(false)
    queueMicrotask(() => {
      if (permission === 2) focusDocumentEditor()
      if (permission === 1 || document.activeElement === document.body) findButtonRef.current?.focus({ preventScroll: true })
    })
  }
  function closePermissionDraft() {
    setOpenedPermissionDraft(null)
    requestAnimationFrame(() => permissionDraftButtonRef.current?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    const shortcut = event => {
      if (permission <= 0 || recoveryDraft || showingPermissionDraft || renaming || sharing || managing || savingTemplate || showHistory || showExport || printSource || showCopy || showGuide || showImages || showOutline ||
          event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !['f', 'p'].includes(event.key.toLowerCase())) return
      event.preventDefault()
      if (event.key.toLowerCase() === 'p') {
        printShortcutTrigger.current = document.activeElement
        setToolsOpen(false)
        setPrintSource('shortcut')
      }
      else openFind()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [permission, recoveryDraft, showingPermissionDraft, renaming, sharing, managing, savingTemplate, showHistory, showExport, printSource, showCopy, showGuide, showImages, showOutline, openFind])
  function saveRawDrafts() {
    try {
      downloadTextFile(draftRecordsJson(docId, unreadableDrafts), `原始草稿-${docId}.json`, 'application/json;charset=utf-8')
      setDraftDownloadNotice('原始草稿副本已生成，请确认浏览器下载完成。')
    } catch {
      setDraftDownloadNotice('下载失败，请重试；原始记录仍保存在此浏览器。')
    }
  }
  function downloadPendingDraft() {
    try {
      const backup = getPendingDraftBackup()
      if (!backup) { message.info('当前暂无待备份的修改。'); return }
      downloadTextFile(draftBackupJson(backup), `本地草稿-${backup.docId}.copage.json`, 'application/json;charset=utf-8')
      message.success('草稿副本已生成，请确认下载完成。')
    } catch {
      message.error('草稿副本未能下载，请重试。')
    }
  }

  return (
    <Layout className="app-shell editor-workspace">
      <header className="topbar editor-topbar" ref={topbarRef}>
        <div className="editor-title-row">
          <Tooltip title={returnTarget.label}><Button type="text" className="editor-return" aria-label={returnTarget.label}
            icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={returnToSource}><span className="editor-action-label">{returnTarget.label}</span></Button></Tooltip>
          <div className="editor-document-context">
            <span className="editor-brand">CoPage</span>
            <h1 className="editor-title"><Popover title="文档标题" content={<p className="editor-full-title">{displayTitle}</p>}
              trigger="click" open={!canNameDocument && titleOpen} onOpenChange={open => { if (!canNameDocument) setTitleOpen(open) }}
              placement="bottom" overlayClassName="editor-title-popover">
              <Button ref={titleButtonRef} className="editor-title-reveal" type="text"
                aria-label={canNameDocument ? '命名文档' : '查看完整标题：' + displayTitle}
                aria-haspopup={canNameDocument ? 'dialog' : undefined} aria-expanded={canNameDocument ? undefined : titleOpen}
                onClick={canNameDocument ? () => setRenameEntry({ docId, source: 'title' }) : undefined}
                onBlur={() => setTitleOpen(false)} onKeyDown={event => { if (event.key === 'Escape') setTitleOpen(false) }}>
                <span className="editor-title-text">{displayTitle}</span>
                {canNameDocument && <EditOutlined className="editor-title-edit-icon" aria-hidden="true" />}
              </Button>
            </Popover></h1>
          </div>
        </div>
        <Space className="editor-actions" size={4}>
          {permission > 0 && <Tooltip title="文档内查找（Ctrl/⌘+F）"><Button ref={findButtonRef} type="text" aria-label="文档内查找"
            icon={<SearchOutlined aria-hidden="true" />} onClick={() => openFind()}><span className="editor-action-label">查找</span></Button></Tooltip>}
          {permission > 0 && <Tooltip title="分享链接"><Button ref={shareButtonRef} type="text" aria-label="分享链接" icon={<ShareAltOutlined aria-hidden="true" />}
            onClick={() => setSharing(true)}><span className="editor-action-label">分享</span></Button></Tooltip>}
          <Dropdown trigger={['click']} autoFocus destroyPopupOnHide transitionName="" open={toolsOpen} overlayClassName={EDITOR_TOOLS_POPUP}
            onOpenChange={setToolsOpen} menu={{ items: tools, onClick: selectTool }}>
            <Button ref={toolsButtonRef} type="text" aria-label="更多文档操作" aria-haspopup="menu" aria-expanded={toolsOpen} icon={<MoreOutlined aria-hidden="true" />}>
              <span className="editor-action-label">更多</span></Button>
          </Dropdown>
        </Space>
      </header>
      <main ref={documentMain} tabIndex={-1} aria-label="文档内容" className="editor-wrap">
        {sectionKey && <span className="editor-section-arrival" role="status">
          {visibleSectionResult?.label && `已定位到章节：${visibleSectionResult.label}`}
        </span>}
        {visibleSectionResult && !visibleSectionResult.label && <Alert className="editor-alert" type="info" showIcon closable
          message="找不到原章节，已打开文档" onClose={() => setSectionResult(null)} />}
        {loadFailed && <PendingCopyHint sourceId={docId} />}
        <div className="editor-status-row" ref={statusRef} hidden={loadFailed} data-draft-write-failed={showDraftWriteFailure}>
          <Space wrap className="editor-save-state">
            {!awaitingDocument && <Tag color={isConnected ? 'green' : 'gold'} icon={<CloudOutlined />}>{connectionText}</Tag>}
            <Typography.Text className={awaitingDocument ? 'editor-opening-status' : 'editor-save-copy'} role="status" aria-live="polite">
              {awaitingDocument ? '正在读取正文…' : <>
                {permission === 2 && !isConnected && '暂不可编辑 · '}
                <span className="editor-save-status">{visibleSaveStatus}</span>
                {showDraftWriteFailure && ' · 本地草稿未写入'}
              </>}
            </Typography.Text>
          </Space>
          {showDraftWriteFailure && !currentPermissionDraft && <Button className="editor-draft-action" onClick={downloadPendingDraft}>下载草稿副本</Button>}
          {currentPermissionDraft && <Button ref={permissionDraftButtonRef} className="editor-draft-action" aria-haspopup="dialog"
            onClick={() => setOpenedPermissionDraft(currentPermissionDraft)}>备份草稿</Button>}
          {isConnected && users.length > 0 && <EditorPresence key={docId} users={users} />}
          {conflictCopy?.live && permission > 0 && <div className="editor-capacity-notice" role="alert">
            <div>本地编辑与已采纳建议冲突。当前是本地副本，未自动合并。</div>
            {conflictCopy.stored && <Button onClick={() => window.location.reload()}>
              保留副本并打开共同正文
            </Button>}
            <Button type="link" onClick={downloadPendingDraft}>下载副本</Button>
          </div>}
          {titleNotice && <div className="editor-title-notice">
            <span role="alert">{titleRetrying ? '正在更新标题…' : '标题暂未更新，请重试'}</span>
            <Button type="link" aria-busy={titleRetrying} aria-disabled={titleRetrying}
              onFocus={() => { titleRetryFocused.current = true }} onBlur={() => { titleRetryFocused.current = false }}
              onMouseDown={event => event.preventDefault()} onClick={retryTitle}>重试标题</Button>
          </div>}
          <div className="editor-image-issue">
            <span aria-live="polite" aria-atomic="true">{imageIssue && (imageIssue.retrying ? '正在加载图片…' : `${imageIssue.count} 张图片未能加载`)}</span>
            {imageIssue && <Button type="link" aria-busy={imageIssue.retrying} aria-disabled={imageIssue.retrying}
              onFocus={() => { imageRetryFocused.current = true }} onBlur={() => { imageRetryFocused.current = false }}
              onMouseDown={event => event.preventDefault()} onClick={imageIssue.retry}>重试图片</Button>}
          </div>
          {editCapacityNotice && permission === 2 && <Alert className="editor-capacity-notice" type="warning" showIcon message={editCapacityNotice} />}
          {!loadFailed && !showCopy && <PendingCopyHint sourceId={docId} />}
          {templateResult && !savingTemplate && <div className="editor-output-result" data-result={templateResult.type}>
            <span role={templateUnconfirmed ? 'alert' : 'status'}>{templateResult.message}</span>
            <Button type="link" onClick={() => {
              if (currentTemplateContext(templateResult.context)) openPersonalTemplates(navigate, templateResult.name, templateResult.id)
            }}>{templateUnconfirmed ? '核对我的模板' : '查看我的模板'}</Button>
            {!templateUnconfirmed && <Button type="text" aria-label="关闭模板保存提示" icon={<CloseOutlined aria-hidden="true" />}
              onMouseDown={event => event.preventDefault()} onClick={event => {
                if (event.currentTarget === document.activeElement) toolsButtonRef.current?.focus({ preventScroll: true })
                setTemplateNotice(null)
              }} />}
          </div>}
        </div>
        {loadFailed && <section className="editor-load-failure" aria-labelledby="editor-load-failure-title">
          <div className="editor-load-failure-copy" role="alert">
            <span className="editor-load-failure-icon" aria-hidden="true">
              {accessDenied ? <LockOutlined /> : <ExclamationCircleOutlined />}
            </span>
            <h2 id="editor-load-failure-title">{loadFailureTitle}</h2>
            {deniedAccount && <p className="editor-load-account">当前登录账号 <strong>{deniedAccount}</strong></p>}
            <p>{error}</p>
          </div>
          <Button type="primary" className="editor-load-retry" onClick={retryOpeningDocument}>重试加载</Button>
        </section>}
        {draftSelectionMissing && <Alert className="editor-alert editor-draft-notice" type="warning" showIcon closable
          message="选中的本地草稿已变化或无法读取"
          description="已打开原文档，未接管其他草稿。请返回本地草稿清单，刷新后重新核对。" />}
        {skippedDraftNotice && <Alert className="editor-alert editor-draft-notice" type="info" showIcon
          message="打开文档时发现其他标签的本地草稿，本页未接管"
          description="请回原标签或工作台的本地草稿核对。本页显示的保存状态仅针对本页编辑；关闭此提示不会删除草稿。"
          action={<Button onClick={dismissSkippedDraftNotice}>关闭提示</Button>} />}
        {unreadableDrafts.length > 0 && <Alert className="editor-alert" type="warning" showIcon
          message={`有 ${unreadableDrafts.length} 份旧草稿无法自动恢复，原始记录已保留`}
          description={<><p>{connection === '加载失败' ? '服务器正文未能加载。' : '当前正文来自服务器已保存版本。'}请保存原始草稿副本留存；它不能直接作为文档导入。</p>
            <Button onClick={saveRawDrafts}>保存原始草稿</Button>
            {draftDownloadNotice && <p role="status">{draftDownloadNotice}</p>}</>} />}
        {error && !loadFailed && !conflictCopy?.live && <Alert className="editor-alert" type="warning" showIcon message={error} />}
        {conflictCopy?.backup && !conflictCopy.live && permission > 0 && !loadFailed && <div className="editor-alert">
          <details>
            <summary>查看冲突副本 · 未自动合并</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '25vh', overflow: 'auto' }}>
              {draftBackupText(conflictCopy.backup)}
            </pre>
            <DraftBackupDownloads backup={conflictCopy.backup} />
          </details>
        </div>}
        {unavailableDrafts.length > 0 && <Alert className="editor-alert" type="info" showIcon
          message="文档未能打开，但此账号的本地草稿仍可保存"
          description={<><p>以下是此浏览器中保存的草稿副本，可能包含未同步内容。保存副本不会恢复原文档访问权限，也不会向服务器提交修改。</p>
            {unavailableDrafts.map(({ key, backup }, index) => <div key={key}>
              {unavailableDrafts.length > 1 && <Typography.Paragraph strong>本地草稿 {index + 1}</Typography.Paragraph>}
              <DraftBackupDownloads backup={backup} />
            </div>)}
            <Button onClick={returnToSource}>稍后处理，{returnTarget.label}</Button></>} />}
        {showFind && permission > 0 && <DocumentFindPanel state={documentFindState} permission={permission}
          focusEpoch={findFocusEpoch} onQuery={queryDocument} onNext={nextDocumentMatch}
          onReplace={replaceDocumentMatch} onReveal={revealDocumentMatch} onClose={closeFind} />}
        <section className="editor-canvas" hidden={loadFailed} aria-busy={awaitingDocument}>
          {awaitingDocument && <div className="editor-writing-column editor-opening-paper" aria-hidden="true">
            <span /><span /><span />
          </div>}
          <div className="editor-writing-column" hidden={awaitingDocument} data-format-available={permission === 2}
            data-format-expanded={formatExpanded} data-find-open={showFind} onKeyDownCapture={closeFormatOnEscape}>
            <div ref={formatControlsRef} className="editor-format-controls">
              {permission === 2 && <Button ref={formatToggleRef} type="text" className="editor-format-toggle" icon={<FontSizeOutlined aria-hidden="true" />}
                disabled={!isConnected && !formatExpanded}
                aria-expanded={formatExpanded} aria-controls={EDITOR_FORMAT_TOOLBAR_ID}
                onMouseDown={event => event.preventDefault()}
                onClick={toggleFormatTools}>
                {formatExpanded ? '收起格式工具' : '格式工具'} <DownOutlined className="editor-format-chevron" aria-hidden="true" />
              </Button>}
              <div ref={toolbarHostRef} />
            </div>
            {permission === 2 && isConnected && <Suggestions key={docId} docId={docId} request={request}
              quillRef={quillRef} owner={isOwner} saved={getSavedRevision} />}
            <div ref={editorHostRef} className="editor-host" aria-label="协同编辑器"
              onClick={event => revealWritingCaret(event, visibleTextTop)}
              onKeyDown={event => revealWritingCaret(event, visibleTextTop)} />
          </div>
        </section>
      </main>
      {showGuide && <LazyUserGuide initialSection="save" triggerRef={toolsButtonRef} onClose={() => setShowGuide(false)} />}
      {showOutline && permission > 0 && <DocumentOutline editorHostRef={editorHostRef} editable={permission === 2} currentHeading={outline.currentHeading}
        triggerRef={toolsButtonRef} onSelect={jumpToHeading} onClose={closeOutline} />}
      {showImages && permission > 0 && <DocumentImagesModal state={documentImagesState} permission={permission}
        onSave={saveDocumentImageDescription} onClose={() => {
          closeDocumentImages(); setShowImages(false)
          queueMicrotask(() => toolsButtonRef.current?.focus({ preventScroll: true }))
        }} />}
      {renaming && permission === 2 && <RenameModal doc={{ id: docId, title }} selectInitialTitle={renaming === 'title'}
        onSaved={refreshTitle} onClose={closeRename} />}
      {(sharing || managing?.fromShare) && <ShareModal open={sharing} docId={docId} isOwner={isOwner && permission === 2}
        editorHostRef={editorHostRef} managementError={shareError} onClose={closeShare}
        onManage={() => openManagement(true)} />}
      {managing && currentManagement(managing) && <CollaboratorModal doc={{ id: docId, title }} returnToShare={managing.fromShare} onClose={() => closeManagement(managing)} />}
      {showHistory && permission > 0 && <LazyEditorTool label="历史版本" triggerRef={toolsButtonRef} onClose={closeHistory}>
        <HistoryDrawer docId={docId} isOwner={isOwner && permission === 2}
          canRestore={canRestoreHistory} onClose={closeHistory} />
      </LazyEditorTool>}
      {showExport && <LazyEditorTool label="导出文档" triggerRef={toolsButtonRef} onClose={closeExport}>
        <ExportModal docId={docId} triggerRef={toolsButtonRef}
          canExport={() => permission > 0 && !recoveryDraft && canExportDocument()} onClose={closeExport} />
      </LazyEditorTool>}
      {showCopy && permission > 0 && <LazyEditorTool label="创建副本" triggerRef={toolsButtonRef} onClose={closeCopy}>
        <CopyModal doc={{ id: docId, title }}
          triggerRef={toolsButtonRef} canCopy={() => permission > 0 && !recoveryDraft && canExportDocument()}
          onClose={closeCopy} onCreated={data => {
            setShowCopy(false)
            navigate(documentHref(data.id, returnTarget.path), {
              state: createdDocumentState(data.id, returnTarget.path, location.state?.documentTitleFilterDraft),
            })
          }} />
      </LazyEditorTool>}
      {savingTemplate && currentTemplateContext(savingTemplate) && <LazyEditorTool key={savingTemplate.id + ':' + savingTemplate.routeKey}
        label="保存为个人模板" triggerRef={toolsButtonRef} onClose={closeTemplate}>
        <SavePersonalTemplateModal doc={savingTemplate} triggerRef={toolsButtonRef}
          canSave={() => currentTemplateContext(savingTemplate) && !recoveryDraft && canExportDocument()}
          onClose={closeTemplate}
          onReview={(name, templateId) => { if (currentTemplateContext(savingTemplate)) openPersonalTemplates(navigate, name, templateId) }}
          onUncertain={name => { if (currentTemplateContext(savingTemplate)) setTemplateNotice({ context: savingTemplate, name, type: 'warning',
            message: '模板保存结果未确认，请先核对再保存。' }) }}
          onSaved={data => {
            if (!currentTemplateContext(savingTemplate)) return
            setTemplateNotice({ context: savingTemplate, name: data.name, id: data.id, type: 'success',
              message: '版本 ' + data.sourceRevision + ' 已保存为个人模板，可以继续编辑。' })
            closeTemplate()
          }} />
      </LazyEditorTool>}
      {printSource && permission > 0 && <LazyEditorTool label="打印预览" triggerRef={printTrigger} onClose={closePrint}>
        <PrintModal docId={docId} triggerRef={printTrigger}
          canPrint={() => permission > 0 && !recoveryDraft && canExportDocument()} onClose={closePrint} />
      </LazyEditorTool>}
      {recoveryDraft && <DraftRecoveryModal key={`${docId}:${recoveryDraft.savedAt}`} draft={recoveryDraft} editable={permission === 2}
        onDiscard={discardDraft} onLater={returnToSource} onRecover={recoverDraft} />}
      {showingPermissionDraft && <Modal className="document-transfer-modal editor-permission-draft-modal" open title="备份未同步的编辑"
        onCancel={closePermissionDraft} footer={<Button onClick={closePermissionDraft}>关闭</Button>}>
        <DraftBackupDownloads backup={currentPermissionDraft} inMemory />
      </Modal>}
    </Layout>
  )
}

function focusReadingHeading(heading) {
  heading.tabIndex = -1
  heading.addEventListener('blur', () => heading.removeAttribute('tabindex'), { once: true })
  heading.focus({ preventScroll: true })
}
