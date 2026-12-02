import { buildSqlDraftCheckMessage } from '../../../shared/sqlDraftChecks.mjs'
import ConnectionNotice from './ConnectionNotice'
import CsvImportDialog from './CsvImportDialog'
import GroupRulesPanel from './GroupRulesPanel'
import { lazy, Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import TableExplorer from './TableExplorer'
import RedisExplorer from './RedisExplorer'
import SessionTabs from './SessionTabs'
import ChatArea from './ChatArea'
import InputArea from './InputArea'
import SqlPane from './SqlPane'
import ChatSettingsDialog from './ChatSettingsDialog'
import ReportStrip from './ReportStrip'
import ReportModal from './ReportModal'
import CommandDialog from './CommandDialog'
import CommandImportDialog from './CommandImportDialog'
import querylogikLogo from '../assets/querylogik-logo.png'
import { parseDataMd, serializeDataMd } from '../../../shared/dataMd.js'
import { assignMentionAliases } from '../../../shared/mentionAliases.js'
import { DEFAULT_MODEL_ID } from '../../../shared/modelCatalog.mjs'
import {
  DEFAULT_CHAT_SETTINGS,
  buildChatTypographyStyle,
  resolveChatFontFamily,
  validateChatSettings
} from '../chatTypography'
import {
  deleteSessionSqlExecutionStates,
  deleteSqlTabExecutionStates,
  getSqlExecutionState,
  hasRunningSqlExecution,
  hasRunningSqlExecutionForSession,
  hasRunningSqlExecutionForTab,
  sqlExecutionKey,
  updateSqlExecutionState
} from '../utils/sqlExecutionCache.mjs'

const ChartGallery = lazy(() => import('./ChartGallery'))

const SLOW_QUERY_WARN_MS = 15_000
const SLOW_QUERY_RETRY_MESSAGE = 'The last query was taking too long. Please try a different approach to get this data faster - for example, use aggregates, add a LIMIT, break it into smaller queries, or sample the data instead of scanning the full table.'
const SLOW_REDIS_RETRY_MESSAGE = 'The last Redis operation was taking too long. Please try a narrower key pattern, inspect a specific key, or summarize a smaller set of keys.'
const REPORT_ACTION_RE = /\b(build|create|generate|produce|make|update|revise|edit|adjust)\b/i
const REPORT_NOUN_RE = /\breports?\b/i

const sessionUsageCache = {}

function isSessionTabPinned(session) {
  return Number.isFinite(session?.pinnedAt)
}

function insertNewUnpinnedSession(sessions, session) {
  const firstUnpinned = sessions.findIndex(existing => !isSessionTabPinned(existing))
  const insertAt = firstUnpinned === -1 ? sessions.length : firstUnpinned
  return [...sessions.slice(0, insertAt), session, ...sessions.slice(insertAt)]
}

function connectionScopeKey(connectionId) {
  return connectionId ? `connection:${connectionId}` : null
}

function groupScopeKey(groupId) {
  return groupId ? `group:${groupId}` : null
}

function groupMeta(group) {
  const count = Array.isArray(group?.connections) ? group.connections.length : 0
  return `${count} connection${count === 1 ? '' : 's'}`
}

function matchesGroupSearch(group, query) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    group.name,
    group.type,
    'group',
    groupMeta(group)
  ].filter(Boolean).join(' ').toLowerCase()
  return haystack.includes(q)
}

function isReportBuildRequest(text) {
  const source = String(text || '')
  return REPORT_ACTION_RE.test(source) && REPORT_NOUN_RE.test(source)
}

function sortedChangelogEntries(entries) {
  const summaries = entries.filter(e => e.startsWith('### Summary'))
  const dated = entries.filter(e => /^\[\d{4}-\d{2}-\d{2}\]/.test(e))
  const others = entries.filter(e => !e.startsWith('### Summary') && !/^\[\d{4}-\d{2}-\d{2}\]/.test(e))
  const sortedDated = [...dated].sort((a, b) => {
    const da = a.match(/^\[(\d{4}-\d{2}-\d{2})\]/)?.[1] ?? ''
    const db = b.match(/^\[(\d{4}-\d{2}-\d{2})\]/)?.[1] ?? ''
    return db.localeCompare(da)
  })
  return [...sortedDated, ...others, ...summaries]
}

function ThemeIcon({ themePref }) {
  if (themePref === 'dark') return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M11.5 9A5.5 5.5 0 0 1 5 2.5a5.5 5.5 0 1 0 6.5 6.5z"/>
    </svg>
  )
  if (themePref === 'system') return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="2" width="12" height="8" rx="1.5"/>
      <path d="M5 12h4M7 10v2"/>
    </svg>
  )
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="7" cy="7" r="2.5"/>
      <path d="M7 1.5V3M7 11v1.5M1.5 7H3M11 7h1.5M3.4 3.4l1.1 1.1M9.5 9.5l1.1 1.1M10.6 3.4l-1.1 1.1M4.5 9.5l-1.1 1.1"/>
    </svg>
  )
}

function SaveSqlDialog({ sql, onCancel, onSave }) {
  const [name, setName] = useState('')
  const trimmedName = name.trim()
  const preview = (sql || '').trim()

  function handleSubmit(e) {
    e.preventDefault()
    if (!trimmedName) return
    onSave(trimmedName)
  }

  return (
    <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={onCancel}>
      <form style={styles.dialog} onSubmit={handleSubmit} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.dialogHeader}>
          <div>
            <div style={styles.dialogTitle}>Save SQL</div>
            <div style={styles.dialogSubtitle}>Give this query a name for the current connection.</div>
          </div>
          <button type="button" style={styles.dialogCloseBtn} onClick={onCancel} aria-label="Close save SQL dialog">
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
            </svg>
          </button>
        </div>
        <input
          style={styles.dialogInput}
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Query name"
          autoFocus
          spellCheck={false}
        />
        <pre style={styles.dialogPreview}>{preview.slice(0, 420)}{preview.length > 420 ? '\n...' : ''}</pre>
        <div style={styles.dialogActions}>
          <button type="button" style={styles.dialogCancelBtn} onClick={onCancel}>Cancel</button>
          <button
            type="submit"
            style={{ ...styles.dialogSaveBtn, ...(!trimmedName ? styles.dialogSaveBtnDisabled : {}) }}
            disabled={!trimmedName}
          >
            Save
          </button>
        </div>
      </form>
    </div>
  )
}

function ChangelogDeleteDialog({ entry, onCancel, onConfirm }) {
  return (
    <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={onCancel}>
      <div style={styles.dialog} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.dialogHeader}>
          <div>
            <div style={styles.dialogTitle}>Delete changelog entry?</div>
            <div style={styles.dialogSubtitle}>This will permanently remove this finding.</div>
          </div>
          <button type="button" style={styles.dialogCloseBtn} onClick={onCancel} aria-label="Close">
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
            </svg>
          </button>
        </div>
        <pre style={{ ...styles.dialogPreview, maxHeight: 80 }}>{entry}</pre>
        <div style={styles.dialogActions}>
          <button type="button" style={styles.dialogCancelBtn} onClick={onCancel}>Cancel</button>
          <button type="button" style={styles.changelogDeleteConfirmBtn} onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  )
}

function ConfirmDeleteDialog({ title, subtitle, preview, confirmLabel = 'Delete', onCancel, onConfirm }) {
  return (
    <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={onCancel}>
      <div style={styles.dialog} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.dialogHeader}>
          <div>
            <div style={styles.dialogTitle}>{title}</div>
            <div style={styles.dialogSubtitle}>{subtitle}</div>
          </div>
          <button type="button" style={styles.dialogCloseBtn} onClick={onCancel} aria-label="Close">
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
            </svg>
          </button>
        </div>
        {preview && <pre style={{ ...styles.dialogPreview, maxHeight: 80 }}>{preview}</pre>}
        <div style={styles.dialogActions}>
          <button type="button" style={styles.dialogCancelBtn} onClick={onCancel}>Cancel</button>
          <button type="button" style={styles.changelogDeleteConfirmBtn} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

function CopyToGroupDialog({
  groups,
  query,
  loading,
  error,
  copyingGroupId,
  onQueryChange,
  onCancel,
  onCopy
}) {
  const filteredGroups = groups.filter(group => matchesGroupSearch(group, query))

  return (
    <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={() => !copyingGroupId && onCancel()}>
      <div style={{ ...styles.dialog, ...styles.copyDialog }} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.dialogHeader}>
          <div>
            <div style={styles.dialogTitle}>Copy chat to group</div>
            <div style={{ ...styles.dialogSubtitle, ...styles.copyDialogSubtitle }}>Continue this chat in a grouped connection so it can pull data from other databases.</div>
          </div>
          <button
            type="button"
            style={styles.dialogCloseBtn}
            onClick={onCancel}
            disabled={Boolean(copyingGroupId)}
            aria-label="Close copy chat dialog"
          >
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
            </svg>
          </button>
        </div>
        {error && <div style={styles.copyError}>{error}</div>}
        <div style={styles.copySearchRow}>
          <svg style={styles.copySearchIcon} width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="6" cy="6" r="4"/>
            <path d="M10 10l2.5 2.5" strokeLinecap="round"/>
          </svg>
          <input
            style={styles.copySearchInput}
            value={query}
            onChange={e => onQueryChange(e.target.value)}
            placeholder="Search groups..."
            autoFocus
            spellCheck={false}
            aria-label="Search groups"
          />
          {query && (
            <button type="button" style={styles.copySearchClear} onClick={() => onQueryChange('')} aria-label="Clear group search">
              <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M2 2l6 6M8 2l-6 6" strokeLinecap="round"/>
              </svg>
            </button>
          )}
        </div>
        {loading ? (
          <div style={styles.copyEmpty}>Loading groups...</div>
        ) : groups.length === 0 ? (
          <div style={styles.copyEmpty}>No eligible groups include this database.</div>
        ) : filteredGroups.length === 0 ? (
          <div style={styles.copyEmpty}>No matches for "{query}".</div>
        ) : (
          <div style={styles.copyList}>
            {filteredGroups.map(group => {
              const copying = copyingGroupId === group.id
              return (
                <button
                  key={group.id}
                  type="button"
                  style={styles.copyItem}
                  onClick={() => onCopy(group)}
                  disabled={Boolean(copyingGroupId)}
                >
                  <span style={styles.copyGroupIcon}>
                    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <ellipse cx="7" cy="3.5" rx="4.4" ry="1.8"/>
                      <path d="M2.6 3.5v4.8c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8V3.5"/>
                      <path d="M2.6 5.9c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8"/>
                    </svg>
                  </span>
                  <span style={styles.copyItemBody}>
                    <span style={styles.copyItemName}>{group.name || 'Untitled group'}</span>
                    <span style={styles.copyItemMeta}>{groupMeta(group)}</span>
                  </span>
                  <span style={styles.copyItemAction}>{copying ? 'Moving...' : 'Move to chat'}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

export default function ChatShell({
  dbInfo,
  onDisconnect,
  onSwitchConnection,
  onReconnected,
  themePref,
  onToggleTheme,
  onError,
  chatSettings = DEFAULT_CHAT_SETTINGS,
  onChatSettingsSave
}) {
  const [csvImport, setCsvImport] = useState(null)
  const [sessions, setSessions] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [messages, setMessages] = useState([])
  const [reports, setReports] = useState([])
  const [pins, setPins] = useState([])
  const [resultNavigation, setResultNavigation] = useState(null)
  const [selectedReportId, setSelectedReportId] = useState(null)
  const [reportModal, setReportModal] = useState(null)
  const [pendingReportDelete, setPendingReportDelete] = useState(null)
  const [pendingSessionDelete, setPendingSessionDelete] = useState(null)
  const [streamingBlocks, setStreamingBlocks] = useState([])
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamingPhase, setStreamingPhase] = useState('thinking')
  const [streamingStep, setStreamingStep] = useState(0)
  const [streamingStartTime, setStreamingStartTime] = useState(null)
  const [busySessionIds, setBusySessionIds] = useState(() => new Set())
  const [duplicatePendingSessionIds, setDuplicatePendingSessionIds] = useState(() => new Set())
  const [contextOpen, setContextOpen] = useState(false)
  const [contextText, setContextText] = useState('')
  const [contextMode, setContextMode] = useState('balanced')
  const [usage, setUsage] = useState(null)
  const [slowQueryWarning, setSlowQueryWarning] = useState(false)
  const [showChat, setShowChat] = useState(true)
  const [showSql, setShowSql] = useState(false)
  const [explorerCollapsed, setExplorerCollapsed] = useState(false)
  const [explorerWidth, setExplorerWidth] = useState(240)
  const [chatWidth, setChatWidth] = useState(520)
  const [sqlRef, setSqlRef] = useState(null)
  const [sqlDraft, setSqlDraft] = useState('')
  const [savedSqls, setSavedSqls] = useState([])
  const [commands, setCommands] = useState([])
  const [commandDialog, setCommandDialog] = useState(null)
  const [commandImportDialog, setCommandImportDialog] = useState(null)
  const [pendingCommandDelete, setPendingCommandDelete] = useState(null)
  const [commandPrefill, setCommandPrefill] = useState(null)
  const [composerDrafts, setComposerDrafts] = useState({})
  const [sqlTabs, setSqlTabs] = useState([{ id: 'default', label: 'SQL', sql: '', savedSqlId: null, originalSql: null }])
  const [activeSqlTabId, setActiveSqlTabId] = useState('default')
  const [, setSqlExecutionRevision] = useState(0)
  const [saveSqlDialog, setSaveSqlDialog] = useState(null)
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false)
  const [model, setModel] = useState(null)
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState(null)
  const [hoveredChangelogEntry, setHoveredChangelogEntry] = useState(null)
  const [copyDialogSessionId, setCopyDialogSessionId] = useState(null)
  const [copyGroupConnections, setCopyGroupConnections] = useState([])
  const [copyGroupQuery, setCopyGroupQuery] = useState('')
  const [copyGroupLoading, setCopyGroupLoading] = useState(false)
  const [copyGroupError, setCopyGroupError] = useState(null)
  const [copyingGroupId, setCopyingGroupId] = useState(null)
  const [copySuccessMessage, setCopySuccessMessage] = useState(null)
  const [contextPanelWidth, setContextPanelWidth] = useState(300)
  const [contextEditorHeight, setContextEditorHeight] = useState(240)
  const [connectionLost, setConnectionLost] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [refreshingConnection, setRefreshingConnection] = useState(false)
  const [showGuidedEducation, setShowGuidedEducation] = useState(false)
  const [isDevMode, setIsDevMode] = useState(false)
  const [chartGalleryOpen, setChartGalleryOpen] = useState(false)
  const [exportingTranscript, setExportingTranscript] = useState(false)
  const [devMenuOpen, setDevMenuOpen] = useState(false)
  const [devPreviewGuidedEducation, setDevPreviewGuidedEducation] = useState(false)
  const [devPreviewIdleNotice, setDevPreviewIdleNotice] = useState(false)
  const [devPreviewConnectionLost, setDevPreviewConnectionLost] = useState(false)
  const saveTimerRef = useRef(null)
  const slowQueryTimerRef = useRef(null)
  const pendingSlowQueryRetryRef = useRef(null)
  const handleSendRef = useRef(null)
  const sqlDraftSaveTimerRef = useRef(null)
  const sqlDraftSaveTargetRef = useRef(null)
  const activeIdRef = useRef(activeId)
  const sessionsRef = useRef(sessions)
  const sessionStreamRef = useRef({})
  const loadSessionRequestRef = useRef(0)
  const chartUpdatesRef = useRef({})
  const duplicatePendingSessionIdsRef = useRef(new Set())
  const isDraggingExplorerRef = useRef(false)
  const isDraggingVRef = useRef(false)
  const isDraggingContextWidthRef = useRef(false)
  const isDraggingContextSplitRef = useRef(false)
  const explorerDragStartRef = useRef({ x: 0, width: 240 })
  const contextWidthDragStartRef = useRef({ x: 0, width: 300 })
  const contextDragStartRef = useRef({ y: 0, height: 240 })
  const contentAreaRef = useRef(null)
  const contextPanelRef = useRef(null)
  const commandPrefillNonceRef = useRef(0)
  const commandImportReturnFocusRef = useRef(null)
  const currentConnKeyRef = useRef(null)
  const reconnectAttemptRef = useRef(null)
  const reconnectAttemptIdRef = useRef(0)
  const autoReconnectScopeRef = useRef(null)
  const componentMountedRef = useRef(true)
  const devMenuRef = useRef(null)
  const isGroup = Boolean(dbInfo?.isGroup)
  const dbType = dbInfo?.credentials?.dbType || dbInfo?.credentials?.type || dbInfo?.dbType || 'postgres'
  const isRedis = !isGroup && dbType === 'redis'
  const connKey = isGroup
    ? groupScopeKey(dbInfo.groupId)
    : connectionScopeKey(dbInfo?.connectionId)
  const composerDraftKey = `${connKey}:${activeId || 'new'}`
  useEffect(() => { setCsvImport(null) }, [connKey])
  const dbUnavailable = connectionLost || reconnecting
  const groupedMembers = useMemo(() => (
    isGroup ? assignMentionAliases(dbInfo?.members || []) : []
  ), [isGroup, dbInfo?.members])
  const mentionTables = isGroup
    ? groupedMembers.flatMap(member => (
        member.schemaTree || []
      ).map(table => ({
        ...table,
        databaseId: member.id,
        databaseName: member.name,
        databaseMentionAlias: member.mentionAlias,
        dbType: member.dbType
      })))
    : isRedis
      ? []
      : (dbInfo?.schemaTree || [])
  currentConnKeyRef.current = connKey

  useEffect(() => {
    componentMountedRef.current = true
    return () => {
      componentMountedRef.current = false
      reconnectAttemptIdRef.current += 1
      reconnectAttemptRef.current = null
      autoReconnectScopeRef.current = null
    }
  }, [])

  function invalidateReconnectAttempt() {
    reconnectAttemptIdRef.current += 1
    reconnectAttemptRef.current = null
    autoReconnectScopeRef.current = null
    setReconnecting(false)
  }

  async function handleSwitchConnection(connection) {
    invalidateReconnectAttempt()
    if (isStreaming) {
      await window.api.chatStop()
      applyActiveStreamState(emptyStreamState(false))
    }
    return onSwitchConnection?.(connection)
  }

  async function handleDisconnect() {
    invalidateReconnectAttempt()
    setConnectionLost(false)
    await onDisconnect?.()
  }

  useEffect(() => {
    if (!connKey) return
    loadSessionRequestRef.current += 1
    chartUpdatesRef.current = {}
    invalidateReconnectAttempt()
    setConnectionLost(false)
    setReconnecting(false)
    setRefreshingConnection(false)
    let cancelled = false
    window.api.sessionsList(connKey).then(list => {
      if (cancelled) return
      setSessions(list)
      sessionsRef.current = list
      if (list.length > 0) loadSession(list[0].id, connKey)
      else {
        activeIdRef.current = null
        setActiveId(null)
        setMessages([])
        setReports([])
        setPins([])
        setResultNavigation(null)
        setSelectedReportId(null)
        setReportModal(null)
      }
    })
    return () => { cancelled = true }
  }, [connKey])

  useEffect(() => {
    let cancelled = false
    if (!connKey) return () => { cancelled = true }
    if (isGroup) {
      setShowGuidedEducation(false)
      return () => { cancelled = true }
    }

    window.api.onboardingGet()
      .then(result => {
        if (!cancelled && !result?.guidedUserEducationTipsSeen) {
          setShowGuidedEducation(true)
        }
      })
      .catch(err => {
        if (!cancelled) {
          onError?.({
            timestamp: Date.now(),
            code: 'ONBOARDING_LOAD_ERROR',
            message: err.message || 'Could not load onboarding state.'
          })
        }
      })

    return () => { cancelled = true }
  }, [connKey, isGroup, onError])

  useEffect(() => { activeIdRef.current = activeId }, [activeId])
  useEffect(() => { sessionsRef.current = sessions }, [sessions])

  async function handleExportTranscript() {
    if (!isDevMode || !activeId || isStreaming || exportingTranscript) return
    setExportingTranscript(true)
    setDevMenuOpen(false)
    try {
      const result = await window.api.sessionsExportTranscriptPdf({ sessionId: activeId, scopeKey: connKey })
      if (!result?.ok && !result?.canceled) throw new Error(result?.error || 'Could not export the transcript.')
    } catch (error) {
      onError?.({ timestamp: Date.now(), code: 'TRANSCRIPT_EXPORT_ERROR', message: error.message || 'Could not export the transcript.' })
    } finally {
      setExportingTranscript(false)
    }
  }

  async function handleDismissGuidedEducation() {
    if (devPreviewGuidedEducation) {
      setDevPreviewGuidedEducation(false)
      return
    }

    setShowGuidedEducation(false)
    try {
      await window.api.onboardingMarkGuidedUserEducationTipsSeen()
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'ONBOARDING_SAVE_ERROR',
        message: err.message || 'Could not save onboarding state.'
      })
    }
  }

  useEffect(() => {
    const unsubscribe = window.api.onConnectionLost(() => {
      const scopeKey = currentConnKeyRef.current
      if (!scopeKey || autoReconnectScopeRef.current === scopeKey) return
      autoReconnectScopeRef.current = scopeKey
      setDevPreviewConnectionLost(false)
      setConnectionLost(false)
      void attemptReconnect({ automatic: true })
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let mounted = true
    window.api.getUpdateStatus().then(status => {
      if (mounted) setIsDevMode(status?.isPackaged === false)
    })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (!devMenuOpen) return undefined

    function closeDevMenu(e) {
      if (devMenuRef.current && devMenuRef.current.contains(e.target)) return
      setDevMenuOpen(false)
    }

    function handleKeydown(e) {
      if (e.key === 'Escape') setDevMenuOpen(false)
    }

    document.addEventListener('mousedown', closeDevMenu)
    document.addEventListener('keydown', handleKeydown)
    return () => {
      document.removeEventListener('mousedown', closeDevMenu)
      document.removeEventListener('keydown', handleKeydown)
    }
  }, [devMenuOpen])

  useEffect(() => {
    if (!copyDialogSessionId) return undefined

    function handleKeydown(e) {
      if (e.key === 'Escape' && !copyingGroupId) {
        setCopyDialogSessionId(null)
      }
    }

    document.addEventListener('keydown', handleKeydown)
    return () => document.removeEventListener('keydown', handleKeydown)
  }, [copyDialogSessionId, copyingGroupId])

  useEffect(() => {
    if (!copySuccessMessage) return undefined
    const timer = setTimeout(() => setCopySuccessMessage(null), 2800)
    return () => clearTimeout(timer)
  }, [copySuccessMessage])

  useEffect(() => {
    return () => clearTimeout(slowQueryTimerRef.current)
  }, [])

  useEffect(() => {
    if (!connKey) return
    window.api.contextGet(connKey).then(setContextText)
  }, [connKey])

  useEffect(() => {
    if (isRedis) {
      setShowSql(false)
    }
  }, [isRedis])

  useEffect(() => {
    let cancelled = false
    setModel(null)
    if (!connKey) return
    window.api.modelGet(connKey).then(nextModel => {
      if (!cancelled) setModel(nextModel || DEFAULT_MODEL_ID)
    })
    return () => { cancelled = true }
  }, [connKey])

  useEffect(() => {
    let cancelled = false
    setSqlDraft('')
    setSqlTabs(prev => prev.map(tab => tab.id === 'default' ? { ...tab, sql: '' } : tab))
    if (!connKey || !activeId || isRedis) return
    window.api.sqlDraftGet(connKey, activeId).then(draft => {
      if (!cancelled) {
        const nextDraft = draft || ''
        setSqlDraft(nextDraft)
        setSqlTabs(prev => prev.map(tab => tab.id === 'default' ? { ...tab, sql: nextDraft } : tab))
      }
    })
    return () => { cancelled = true }
  }, [connKey, activeId, isRedis])

  useEffect(() => {
    let cancelled = false
    setSavedSqls([])
    setSqlTabs([{ id: 'default', label: 'SQL', sql: '', savedSqlId: null, originalSql: null }])
    setActiveSqlTabId('default')
    if (!connKey || isRedis) return
    window.api.savedSqlsList(connKey).then(list => {
      if (!cancelled) setSavedSqls(Array.isArray(list) ? list : [])
    })
    return () => { cancelled = true }
  }, [connKey, isRedis])

  useEffect(() => {
    let cancelled = false
    setCommands([])
    setCommandPrefill(null)
    setCommandDialog(null)
    setCommandImportDialog(null)
    setPendingCommandDelete(null)
    if (!connKey || isRedis) return () => { cancelled = true }
    window.api.commandsList(connKey)
      .then(list => {
        if (!cancelled) setCommands(Array.isArray(list) ? list : [])
      })
      .catch(error => {
        if (!cancelled) onError?.({ timestamp: Date.now(), code: 'COMMAND_LIST_ERROR', message: error.message || 'Could not load commands.' })
      })
    return () => { cancelled = true }
  }, [connKey, isRedis, onError])

  useEffect(() => {
    function onMouseMove(e) {
      if (isDraggingExplorerRef.current) {
        const nextWidth = explorerDragStartRef.current.width + (e.clientX - explorerDragStartRef.current.x)
        setExplorerWidth(Math.max(200, Math.min(380, nextWidth)))
      }
      if (isDraggingVRef.current && contentAreaRef.current) {
        const rect = contentAreaRef.current.getBoundingClientRect()
        setChatWidth(Math.max(280, Math.min(rect.width - 280, e.clientX - rect.left)))
      }
      if (isDraggingContextWidthRef.current) {
        const nextWidth = contextWidthDragStartRef.current.width + (contextWidthDragStartRef.current.x - e.clientX)
        setContextPanelWidth(Math.max(260, Math.min(520, nextWidth)))
      }
      if (isDraggingContextSplitRef.current) {
        const panelHeight = contextPanelRef.current?.getBoundingClientRect().height || 0
        const maxHeight = Math.max(120, panelHeight - 220)
        const nextHeight = contextDragStartRef.current.height + (e.clientY - contextDragStartRef.current.y)
        setContextEditorHeight(Math.max(100, Math.min(maxHeight, nextHeight)))
      }
    }
    function onMouseUp() {
      if (isDraggingExplorerRef.current) {
        isDraggingExplorerRef.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
      if (isDraggingVRef.current) { isDraggingVRef.current = false; document.body.style.cursor = '' }
      if (isDraggingContextWidthRef.current) {
        isDraggingContextWidthRef.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
      if (isDraggingContextSplitRef.current) {
        isDraggingContextSplitRef.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => { window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp) }
  }, [])

  function toggleChat() {
    if (showChat && !showSql) return
    setShowChat(v => !v)
  }

  function toggleSql() {
    if (isRedis || (showSql && !showChat)) return
    setShowSql(v => !v)
  }

  function handleExplorerResizeMouseDown(e) {
    e.preventDefault()
    isDraggingExplorerRef.current = true
    explorerDragStartRef.current = { x: e.clientX, width: explorerWidth }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  async function handleModelChange(nextModel) {
    if (!connKey) return
    const result = await window.api.modelSet(connKey, nextModel)
    if (result?.ok) setModel(result.model)
  }

  function handleContextChange(val) {
    const { changelogEntries } = parseDataMd(contextText)
    const nextContextText = serializeDataMd(val, changelogEntries)
    setContextText(nextContextText)
    if (!connKey) return
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      window.api.contextSave(connKey, nextContextText)
    }, 600)
  }

  function handleContextSplitMouseDown(e) {
    e.preventDefault()
    isDraggingContextSplitRef.current = true
    contextDragStartRef.current = { y: e.clientY, height: contextEditorHeight }
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
  }

  function handleContextWidthMouseDown(e) {
    e.preventDefault()
    isDraggingContextWidthRef.current = true
    contextWidthDragStartRef.current = { x: e.clientX, width: contextPanelWidth }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  function handleDeleteChangelogEntry(entry) {
    const { context, changelogEntries } = parseDataMd(contextText)
    const updatedEntries = changelogEntries.filter(e => e !== entry)
    const nextContextText = serializeDataMd(context, updatedEntries)
    setContextText(nextContextText)
    setPendingDeleteEntry(null)
    if (!connKey) return
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      window.api.contextSave(connKey, nextContextText)
    }, 600)
  }

  function handleSqlDraftChange(val) {
    setSqlDraft(val)
    setSqlTabs(prev => prev.map(tab => tab.id === 'default' ? { ...tab, sql: val } : tab))
    if (!connKey || !activeId) return
    const draftConnKey = connKey
    const draftSessionId = activeId
    clearTimeout(sqlDraftSaveTimerRef.current)
    sqlDraftSaveTargetRef.current = { connKey: draftConnKey, sessionId: draftSessionId }
    sqlDraftSaveTimerRef.current = setTimeout(() => {
      window.api.sqlDraftSave(draftConnKey, draftSessionId, val)
      sqlDraftSaveTargetRef.current = null
    }, 600)
  }

  function handleActiveSqlChange(val) {
    if (activeSqlTabId === 'default') {
      handleSqlDraftChange(val)
      return
    }
    setSqlTabs(prev => prev.map(tab => tab.id === activeSqlTabId ? { ...tab, sql: val } : tab))
  }

  function handleRequestSaveSql(sql) {
    const trimmedSql = String(sql || '').trim()
    if (!trimmedSql) return
    setSaveSqlDialog({ sql: trimmedSql })
  }

  async function handleConfirmSaveSql(name) {
    if (!connKey || !saveSqlDialog?.sql) return
    const result = await window.api.savedSqlsSave(connKey, { name, sql: saveSqlDialog.sql })
    if (result?.ok) {
      setSavedSqls(prev => [result.entry, ...prev])
      setSaveSqlDialog(null)
    }
  }

  function handleOpenSavedSql(savedSql) {
    if (isRedis) return
    const existing = sqlTabs.find(tab => tab.savedSqlId === savedSql.id)
    if (existing) {
      setActiveSqlTabId(existing.id)
    } else {
      const tab = {
        id: `saved-${savedSql.id}-${Date.now()}`,
        label: savedSql.name,
        sql: savedSql.sql,
        savedSqlId: savedSql.id,
        originalSql: savedSql.sql
      }
      setSqlTabs(prev => [...prev, tab])
      setActiveSqlTabId(tab.id)
    }
    setShowSql(true)
  }

  function handleOpenSqlDraft(sql) {
    if (isRedis) return
    const trimmedSql = String(sql || '').trim()
    if (!trimmedSql) return
    const tab = {
      id: `draft-${Date.now()}`,
      label: 'Suggested SQL',
      sql: trimmedSql,
      savedSqlId: null,
      originalSql: null
    }
    setSqlTabs(prev => [...prev, tab])
    setActiveSqlTabId(tab.id)
    setShowSql(true)
  }

  async function handleOverwriteSave(tabId) {
    const tab = sqlTabs.find(item => item.id === tabId)
    if (!tab?.savedSqlId || !connKey) return
    const savedSql = savedSqls.find(item => item.id === tab.savedSqlId)
    if (!savedSql) return
    if (!window.confirm(`Overwrite "${savedSql.name}"?`)) return

    const result = await window.api.savedSqlsUpdate(connKey, tab.savedSqlId, { sql: tab.sql })
    if (result?.ok) {
      setSavedSqls(prev => prev.map(item => item.id === tab.savedSqlId ? result.entry : item))
      setSqlTabs(prev => prev.map(item => item.id === tabId ? { ...item, originalSql: tab.sql } : item))
    }
  }

  async function handleDeleteSavedSql(id) {
    if (!connKey) return
    const result = await window.api.savedSqlsDelete(connKey, id)
    if (result?.ok) {
      const closingTabIds = sqlTabs.filter(tab => tab.savedSqlId === id).map(tab => tab.id)
      if (closingTabIds.some(tabId => hasRunningSqlExecutionForTab(connKey, tabId))) {
        await window.api.dbQueryStop()
      }
      closingTabIds.forEach(tabId => deleteSqlTabExecutionStates(connKey, tabId))
      setSavedSqls(prev => prev.filter(item => item.id !== id))
      setSqlTabs(prev => {
        const next = prev.filter(tab => tab.savedSqlId !== id)
        if (!next.some(tab => tab.id === activeSqlTabId)) setActiveSqlTabId('default')
        return next.length ? next : [{ id: 'default', label: 'SQL', sql: '', savedSqlId: null, originalSql: null }]
      })
    }
  }

  async function handleRenameSavedSql(id, newName) {
    if (!connKey || !newName?.trim()) return
    const result = await window.api.savedSqlsUpdate(connKey, id, { name: newName.trim() })
    if (result?.ok) {
      setSavedSqls(prev => prev.map(item => item.id === id ? result.entry : item))
      setSqlTabs(prev => prev.map(tab => tab.savedSqlId === id ? { ...tab, label: result.entry.name } : tab))
    }
  }

  function openCreateCommand(prompt) {
    if (isRedis || !String(prompt || '').trim()) return
    setCommandDialog({ mode: 'create', initialPrompt: prompt, busy: false, error: '' })
  }

  function openEditCommand(command) {
    setCommandDialog({ mode: 'edit', command, initialPrompt: '', busy: false, error: '' })
  }

  function reportCommandError(code, message) {
    onError?.({ timestamp: Date.now(), code, message })
  }

  async function saveCommand(input) {
    if (!connKey || !commandDialog) return
    const requestScopeKey = connKey
    const isEdit = commandDialog.mode === 'edit'
    setCommandDialog(current => ({ ...current, busy: true, error: '' }))
    try {
      const result = isEdit
        ? await window.api.commandsUpdate(connKey, commandDialog.command.id, input)
        : await window.api.commandsCreate(connKey, input)
      if (result?.ok === false) {
        const message = result.error || `Could not ${isEdit ? 'update' : 'create'} command.`
        if (currentConnKeyRef.current === requestScopeKey) {
          setCommandDialog(current => ({ ...current, busy: false, error: message }))
          reportCommandError(isEdit ? 'COMMAND_UPDATE_ERROR' : 'COMMAND_CREATE_ERROR', message)
        }
        return
      }
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommands(current => [result.entry, ...current.filter(command => command.id !== result.entry.id)])
        setCommandDialog(null)
      }
    } catch (error) {
      const message = error.message || `Could not ${isEdit ? 'update' : 'create'} command.`
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommandDialog(current => ({ ...current, busy: false, error: message }))
        reportCommandError(isEdit ? 'COMMAND_UPDATE_ERROR' : 'COMMAND_CREATE_ERROR', message)
      }
    }
  }

  function insertCommand(command) {
    if (!command?.prompt) return
    setShowChat(true)
    const nonce = ++commandPrefillNonceRef.current
    setCommandPrefill({ nonce, prompt: command.prompt, commandId: command.id })
  }

  async function confirmDeleteCommand() {
    if (!connKey || !pendingCommandDelete) return
    const requestScopeKey = connKey
    const command = pendingCommandDelete
    setPendingCommandDelete(null)
    try {
      const result = await window.api.commandsDelete(connKey, command.id)
      if (result?.ok === false) throw new Error(result.error || 'Could not delete command.')
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommands(current => current.filter(item => item.id !== command.id))
      }
    } catch (error) {
      const message = error.message || 'Could not delete command.'
      if (currentConnKeyRef.current === requestScopeKey) reportCommandError('COMMAND_DELETE_ERROR', message)
    }
  }

  async function downloadCommands(command = null) {
    if (!connKey) return
    const requestScopeKey = connKey
    try {
      const result = await window.api.commandsExport(connKey, command?.id || null)
      if (result?.canceled) return
      if (result?.ok === false) throw new Error(result.error || 'Could not download Commands.')
    } catch (error) {
      if (currentConnKeyRef.current === requestScopeKey) {
        reportCommandError('COMMAND_EXPORT_ERROR', error.message || 'Could not download Commands.')
      }
    }
  }

  async function openCommandImport() {
    if (!connKey) return
    commandImportReturnFocusRef.current = document.activeElement
    const requestScopeKey = connKey
    try {
      const preview = await window.api.commandsImportPreview(connKey)
      if (preview?.canceled) return
      if (preview?.ok === false) throw new Error(preview.error || 'Could not preview the Commands file.')
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommandImportDialog({ preview, busy: false, error: '', result: null })
      }
    } catch (error) {
      if (currentConnKeyRef.current === requestScopeKey) {
        reportCommandError('COMMAND_IMPORT_PREVIEW_ERROR', error.message || 'Could not preview the Commands file.')
      }
    }
  }

  function closeCommandImport() {
    if (commandImportDialog?.busy) return
    setCommandImportDialog(null)
    requestAnimationFrame(() => commandImportReturnFocusRef.current?.focus?.())
  }

  async function confirmCommandImport() {
    if (!connKey || !commandImportDialog?.preview) return
    const requestScopeKey = connKey
    const readyCommands = commandImportDialog.preview.items
      .filter(item => item.status === 'ready')
      .map(item => item.command)
    setCommandImportDialog(current => ({ ...current, busy: true, error: '' }))
    try {
      const result = await window.api.commandsImport(connKey, readyCommands)
      if (result?.ok === false) throw new Error(result.error || 'Could not upload Commands.')
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommands(Array.isArray(result.commands) ? result.commands : [])
        setCommandImportDialog(current => ({
          ...current,
          busy: false,
          result: {
            importedCount: result.importedCount || 0,
            skippedCount: (current.preview.skippedCount || 0) + (result.skippedCount || 0)
          }
        }))
      }
    } catch (error) {
      const message = error.message || 'Could not upload Commands.'
      if (currentConnKeyRef.current === requestScopeKey) {
        setCommandImportDialog(current => ({ ...current, busy: false, error: message }))
        reportCommandError('COMMAND_IMPORT_ERROR', message)
      }
    }
  }

  async function handleCloseSqlTab(tabId) {
    if (tabId === 'default') return
    if (hasRunningSqlExecutionForTab(connKey, tabId)) await window.api.dbQueryStop()
    deleteSqlTabExecutionStates(connKey, tabId)
    setSqlTabs(prev => {
      const idx = prev.findIndex(tab => tab.id === tabId)
      const next = prev.filter(tab => tab.id !== tabId)
      if (activeSqlTabId === tabId) {
        setActiveSqlTabId(next[Math.max(0, idx - 1)]?.id || 'default')
      }
      return next
    })
  }

  function emptyStreamState(isStreamingValue = false) {
    return {
      blocks: [],
      isStreaming: isStreamingValue,
      usage: null,
      slowQueryWarning: false,
      phase: 'thinking',
      reportMode: false,
      step: 0,
      startTime: isStreamingValue ? Date.now() : null
    }
  }

  function sessionExists(id) {
    return sessionsRef.current.some(session => session.id === id)
  }

  function applyActiveStreamState(state) {
    setStreamingBlocks(state.blocks)
    setIsStreaming(state.isStreaming)
    setUsage(state.usage)
    setSlowQueryWarning(Boolean(state.slowQueryWarning))
    setStreamingPhase(state.phase || 'thinking')
    setStreamingStep(state.step || 0)
    setStreamingStartTime(state.startTime || null)
  }

  function updateSessionStream(sessionId, updater) {
    if (!sessionId) return
    const prev = sessionStreamRef.current[sessionId] || emptyStreamState(true)
    const next = updater(prev)
    sessionStreamRef.current[sessionId] = next
    if (sessionId === activeIdRef.current) applyActiveStreamState(next)
  }

  function failPendingSend(sessionId, error) {
    if (!sessionId || !sessionStreamRef.current[sessionId]) return
    const message = error || 'Message could not be sent.'
    onError?.({ timestamp: Date.now(), code: 'CHAT_SEND_ERROR', message })
    delete sessionStreamRef.current[sessionId]
    setBusySessionIds(prev => {
      if (!prev.has(sessionId)) return prev
      const next = new Set(prev)
      next.delete(sessionId)
      return next
    })
    if (sessionId !== activeIdRef.current) return
    clearTimeout(slowQueryTimerRef.current)
    setIsStreaming(false)
    setSlowQueryWarning(false)
    setStreamingPhase('thinking')
    setStreamingStep(0)
    setStreamingStartTime(null)
    setStreamingBlocks([{ type: 'text', content: `Error: ${message}` }])
  }

  function applyChartUpdates(sessionId, messages) {
    const updates = chartUpdatesRef.current[sessionId]
    if (!updates) return messages
    return messages.map(message => Array.isArray(message.content) ? {
      ...message,
      content: message.content.map(block => {
        const update = updates[block.id]
        return block.type === 'advanced_chart' && update && (block.revision || 1) < update.revision
          ? { ...block, config: update.config, revision: update.revision } : block
      })
    } : message)
  }

  async function loadSession(id, requestScopeKey = connKey) {
    if (!id || currentConnKeyRef.current !== requestScopeKey) return false
    const requestId = ++loadSessionRequestRef.current
    activeIdRef.current = id
    setActiveId(id)
    setMessages([])
    setReports([])
    setPins([])
    setResultNavigation(null)
    const inFlight = sessionStreamRef.current[id]
    applyActiveStreamState(inFlight || { ...emptyStreamState(false), usage: sessionUsageCache[id] || null })
    const [msgs, sessionReports, sessionPins] = await Promise.all([
      window.api.sessionsMessages(id, requestScopeKey),
      window.api.reportsList(id, requestScopeKey),
      isRedis ? Promise.resolve([]) : window.api.pinsList(id, requestScopeKey)
    ])
    if (
      !componentMountedRef.current ||
      currentConnKeyRef.current !== requestScopeKey ||
      loadSessionRequestRef.current !== requestId ||
      activeIdRef.current !== id
    ) return false
    setMessages(applyChartUpdates(id, msgs))
    setReports(sessionReports || [])
    setPins(sessionPins || [])
    setSelectedReportId(prev => (sessionReports || []).some(report => report.id === prev) ? prev : null)
    setReportModal(prev => prev && (sessionReports || []).some(report => report.id === prev.id) ? prev : null)
    return true
  }

  async function handleNew() {
    if (!connKey) return
    const session = await window.api.sessionsCreate({ title: 'New session', scopeKey: connKey })
    if (session?.ok === false) return
    setSessions(prev => {
      const next = insertNewUnpinnedSession(prev, session)
      sessionsRef.current = next
      return next
    })
    activeIdRef.current = session.id
    setActiveId(session.id)
    setMessages([])
    setReports([])
    setPins([])
    setResultNavigation(null)
    setSelectedReportId(null)
    setReportModal(null)
    applyActiveStreamState(emptyStreamState(false))
  }

  async function handleReorderSessionTabs(orderedSessionIds, pinned) {
    try {
      const result = await window.api.sessionsReorder({ scopeKey: connKey, pinned, orderedSessionIds })
      if (!result?.ok) throw new Error(result?.error || 'Could not reorder tabs.')
      setSessions(result.sessions || [])
      sessionsRef.current = result.sessions || []
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'SESSION_TAB_REORDER_ERROR',
        message: err.message || 'Could not reorder tabs.'
      })
    }
  }

  async function handleToggleSessionTabPin(sessionId, pinned) {
    try {
      const result = await window.api.sessionsSetPinned({ sessionId, scopeKey: connKey, pinned })
      if (!result?.ok) throw new Error(result?.error || 'Could not update pinned tabs.')
      setSessions(result.sessions || [])
      sessionsRef.current = result.sessions || []
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'SESSION_TAB_PIN_ERROR',
        message: err.message || 'Could not update pinned tabs.'
      })
    }
  }

  async function handleRenameSessionTab(sessionId, title) {
    const requestScopeKey = connKey
    try {
      const result = await window.api.sessionsRename({ sessionId, scopeKey: requestScopeKey, title })
      if (!result?.ok) throw new Error(result?.error || 'Could not rename tab.')
      if (currentConnKeyRef.current !== requestScopeKey) return true
      setSessions(result.sessions || [])
      sessionsRef.current = result.sessions || []
      return true
    } catch (err) {
      if (currentConnKeyRef.current !== requestScopeKey) return false
      onError?.({
        timestamp: Date.now(),
        code: 'SESSION_TAB_RENAME_ERROR',
        message: err.message || 'Could not rename tab.'
      })
      return false
    }
  }

  async function handleDuplicateSession(sessionId) {
    if (!sessionId || sessionStreamRef.current[sessionId]?.isStreaming || duplicatePendingSessionIdsRef.current.has(sessionId)) return
    const requestScopeKey = connKey
    duplicatePendingSessionIdsRef.current.add(sessionId)
    setDuplicatePendingSessionIds(new Set(duplicatePendingSessionIdsRef.current))
    try {
      const result = await window.api.sessionsDuplicate({ sessionId, scopeKey: requestScopeKey })
      if (!result?.ok) throw new Error(result?.error || 'Could not duplicate chat.')
      if (currentConnKeyRef.current !== requestScopeKey) return
      setSessions(result.sessions || [])
      sessionsRef.current = result.sessions || []
      delete sessionUsageCache[result.session.id]
      await loadSession(result.session.id, requestScopeKey)
    } catch (err) {
      if (currentConnKeyRef.current !== requestScopeKey) return
      onError?.({
        timestamp: Date.now(),
        code: 'SESSION_DUPLICATE_ERROR',
        message: err.message || 'Could not duplicate chat.'
      })
    } finally {
      duplicatePendingSessionIdsRef.current.delete(sessionId)
      if (componentMountedRef.current) {
        setDuplicatePendingSessionIds(new Set(duplicatePendingSessionIdsRef.current))
      }
    }
  }

  async function performDeleteSession(id) {
    if (sqlDraftSaveTargetRef.current?.sessionId === id) {
      clearTimeout(sqlDraftSaveTimerRef.current)
      sqlDraftSaveTargetRef.current = null
    }
    const deletingActiveManualQuery = hasRunningSqlExecutionForSession(connKey, id)
    if (deletingActiveManualQuery) await window.api.dbQueryStop()
    await window.api.sessionsDelete(id, connKey)
    deleteSessionSqlExecutionStates(connKey, id)
    setComposerDrafts(prev => {
      const key = `${connKey}:${id}`
      if (!Object.prototype.hasOwnProperty.call(prev, key)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    delete sessionStreamRef.current[id]
    delete chartUpdatesRef.current[id]
    setBusySessionIds(prev => {
      if (!prev.has(id)) return prev
      const nextBusy = new Set(prev)
      nextBusy.delete(id)
      return nextBusy
    })
    const next = sessions.filter(s => s.id !== id)
    setSessions(next)
    sessionsRef.current = next
    if (id === activeId) {
      if (next.length > 0) loadSession(next[0].id)
      else {
        activeIdRef.current = null
        setActiveId(null)
        setMessages([])
        setReports([])
        setPins([])
        setResultNavigation(null)
        setSelectedReportId(null)
        setReportModal(null)
        applyActiveStreamState(emptyStreamState(false))
      }
    }
  }

  async function handleDelete(id) {
    const sessionReports = id === activeId ? reports : await window.api.reportsList(id, connKey)
    if ((sessionReports || []).length > 0) {
      setPendingSessionDelete({ id, reportCount: sessionReports.length })
      return
    }
    await performDeleteSession(id)
  }

  async function openCopyToGroupDialog(sessionId) {
    if (!sessionId || !connKey) return
    setCopyDialogSessionId(sessionId)
    setCopyGroupConnections([])
    setCopyGroupQuery('')
    setCopyGroupError(null)
    setCopySuccessMessage(null)
    setCopyGroupLoading(true)

    try {
      const list = await window.api.connectionsList()
      const groups = (Array.isArray(list) ? list : []).filter(conn => conn.type === 'group')
      const eligibleGroups = groups.filter(group => {
        if (isGroup) return group.id !== dbInfo?.groupId
        return Array.isArray(group.connections) && group.connections.includes(dbInfo?.connectionId)
      })
      setCopyGroupConnections(eligibleGroups)
    } catch (err) {
      const message = err.message || 'Could not load groups.'
      setCopyGroupError(message)
      onError?.({ timestamp: Date.now(), code: 'SESSION_COPY_GROUPS_ERROR', message })
    } finally {
      setCopyGroupLoading(false)
    }
  }

  async function handleCopyToGroup(targetGroup) {
    if (!copyDialogSessionId || !targetGroup?.id || copyingGroupId || !connKey) return
    setCopyingGroupId(targetGroup.id)
    setCopyGroupError(null)

    try {
      const result = await window.api.sessionsCopyToGroup({
        sessionId: copyDialogSessionId,
        sourceScopeKey: connKey,
        targetGroupId: targetGroup.id
      })
      if (!result?.ok) throw new Error(result?.error || 'Could not copy chat.')
      setCopyDialogSessionId(null)
      setCopyGroupQuery('')
      setCopyGroupConnections([])
      setCopySuccessMessage(`Copied to ${targetGroup.name || 'group'}.`)
    } catch (err) {
      const message = err.message || 'Could not copy chat.'
      setCopyGroupError(message)
      onError?.({ timestamp: Date.now(), code: 'SESSION_COPY_ERROR', message })
    } finally {
      setCopyingGroupId(null)
    }
  }

  const handleStreamEvent = useCallback((evt) => {
    const sid = evt.sessionId || activeIdRef.current
    const isActive = sid && sid === activeIdRef.current
    const isDeletedSessionEvent = evt.sessionId && !sessionExists(sid) && !sessionStreamRef.current[sid]

    if (evt.type === 'text_delta') {
      if (isDeletedSessionEvent) return
      updateSessionStream(sid, prev => {
        const blocks = prev.blocks || []
        const last = blocks[blocks.length - 1]
        const nextBlocks = last?.type === 'text'
          ? [...blocks.slice(0, -1), { ...last, content: last.content + evt.text }]
          : [...blocks, { type: 'text', content: evt.text }]
        return {
          ...prev,
          blocks: nextBlocks,
          isStreaming: true,
          phase: prev.phase === 'writing' ? prev.phase : 'writing',
          startTime: prev.startTime || Date.now()
        }
      })
    } else if (evt.type === 'tool_start') {
      if (isDeletedSessionEvent) return
      clearTimeout(slowQueryTimerRef.current)
      const isSqlTool = Boolean(evt.sql)
      const isRedisTool = Boolean(evt.redisAction)
      updateSessionStream(sid, prev => ({
        ...prev,
        slowQueryWarning: false,
        isStreaming: true,
        phase: isSqlTool || isRedisTool ? 'querying' : 'working',
        step: isSqlTool || isRedisTool ? (prev.step || 0) + 1 : (prev.step || 0),
        startTime: prev.startTime || Date.now(),
        blocks: isSqlTool || isRedisTool
          ? [...(prev.blocks || []), {
              type: 'tool_call',
              sql: evt.sql,
              redisAction: evt.redisAction,
              redisKey: evt.redisKey,
              redisPattern: evt.redisPattern,
              databaseId: evt.databaseId,
              databaseName: evt.databaseName,
              status: 'running'
            }]
          : (prev.blocks || [])
      }))
      if (isSqlTool || isRedisTool) {
        slowQueryTimerRef.current = setTimeout(() => {
          updateSessionStream(sid, prev => ({ ...prev, slowQueryWarning: true }))
        }, SLOW_QUERY_WARN_MS)
      }
    } else if (evt.type === 'tool_result') {
      if (isDeletedSessionEvent) return
      clearTimeout(slowQueryTimerRef.current)
      updateSessionStream(sid, prev => {
        const blocks = prev.blocks || []
        const idx = [...blocks].reverse().findIndex(b => b.type === 'tool_call' && b.status === 'running')
        if (idx === -1) return { ...prev, slowQueryWarning: false }
        const realIdx = blocks.length - 1 - idx
        const updated = [...blocks]
        updated[realIdx] = evt.redisResult
          ? { ...updated[realIdx], status: 'done', redisResult: evt.redisResult }
          : {
              ...updated[realIdx],
              status: 'done',
              databaseId: evt.databaseId,
              databaseName: evt.databaseName,
              modelContextMode: evt.modelContextMode,
              modelRowsIncluded: evt.modelRowsIncluded,
              profileRowsScanned: evt.profileRowsScanned,
              result: { columns: evt.columns, rows: evt.rows, rowCount: evt.rowCount }
            }
        return {
          ...prev,
          slowQueryWarning: false,
          phase: updated[realIdx].sql || updated[realIdx].redisAction
            ? (prev.reportMode ? 'building_report' : 'reviewing')
            : prev.phase,
          blocks: updated
        }
      })
    } else if (evt.type === 'tool_error') {
      if (isDeletedSessionEvent) return
      clearTimeout(slowQueryTimerRef.current)
      updateSessionStream(sid, prev => {
        const blocks = prev.blocks || []
        const idx = [...blocks].reverse().findIndex(b => b.type === 'tool_call' && b.status === 'running')
        if (idx === -1) return { ...prev, slowQueryWarning: false }
        const realIdx = blocks.length - 1 - idx
        const updated = [...blocks]
        updated[realIdx] = { ...updated[realIdx], status: 'error', databaseId: evt.databaseId, databaseName: evt.databaseName, error: evt.error }
        return {
          ...prev,
          slowQueryWarning: false,
          phase: updated[realIdx].sql || updated[realIdx].redisAction
            ? (prev.reportMode ? 'building_report' : 'reviewing')
            : prev.phase,
          blocks: updated
        }
      })
    } else if (evt.type === 'sql_draft') {
      if (isDeletedSessionEvent) return
      updateSessionStream(sid, prev => ({
        ...prev,
        isStreaming: true,
        phase: 'writing',
        startTime: prev.startTime || Date.now(),
        blocks: [...(prev.blocks || []), { type: 'tool_call', sql: evt.sql, summary: evt.summary, databaseId: evt.databaseId, databaseName: evt.databaseName, status: 'draft' }]
      }))
    } else if (evt.type === 'chart') {
      if (isDeletedSessionEvent) return
      updateSessionStream(sid, prev => ({
        ...prev,
        blocks: [...(prev.blocks || []), { type: 'chart', config: evt.config }]
      }))
    } else if (evt.type === 'advanced_chart') {
      if (isDeletedSessionEvent) return
      updateSessionStream(sid, prev => ({
        ...prev,
        blocks: [...(prev.blocks || []), { id: evt.id, type: 'advanced_chart', config: evt.config, revision: evt.revision }]
      }))
    } else if (evt.type === 'chart_updated') {
      if (isDeletedSessionEvent) return
      const updates = chartUpdatesRef.current[sid] || (chartUpdatesRef.current[sid] = {})
      if (!updates[evt.blockId] || updates[evt.blockId].revision < evt.revision) {
        updates[evt.blockId] = { config: evt.config, revision: evt.revision }
      }
      const updateBlock = block => block.type === 'advanced_chart' && block.id === evt.blockId && (block.revision || 1) < evt.revision
        ? { ...block, config: evt.config, revision: evt.revision } : block
      updateSessionStream(sid, prev => {
        const blocks = (prev.blocks || []).map(updateBlock)
        if (evt.reference && !blocks.some(block => block.id === evt.reference.id)) blocks.push(evt.reference)
        return { ...prev, blocks }
      })
      if (isActive) {
        setMessages(previous => previous.map(message => Array.isArray(message.content)
          ? { ...message, content: message.content.map(updateBlock) } : message))
        setPins(previous => previous.map(pin => pin.blockId === evt.blockId
          ? { ...pin, label: evt.config.title || 'Chart' } : pin))
      }
    } else if (evt.type === 'rich_response') {
      if (isDeletedSessionEvent) return
      updateSessionStream(sid, prev => ({
        ...prev,
        isStreaming: true,
        phase: 'writing',
        startTime: prev.startTime || Date.now(),
        blocks: [...(prev.blocks || []), {
          id: evt.id,
          type: 'rich_response',
          title: evt.title,
          html: evt.html,
          contextText: evt.contextText
        }]
      }))
    } else if (evt.type === 'report_created' || evt.type === 'report_updated') {
      if (isDeletedSessionEvent) return
      const report = evt.report
      if (report && isActive) {
        setReports(prev => {
          const exists = prev.some(entry => entry.id === report.id)
          return exists
            ? prev.map(entry => entry.id === report.id ? report : entry)
            : [...prev, report]
        })
        setSelectedReportId(report.id)
        if (reportModal?.id === report.id) {
          window.api.reportsGet(sid, connKey, report.id).then(result => {
            if (result?.ok) setReportModal(result.report)
          })
        }
      }
      updateSessionStream(sid, prev => ({
        ...prev,
        isStreaming: true,
        phase: 'writing',
        startTime: prev.startTime || Date.now(),
        blocks: [...(prev.blocks || []), {
          type: 'report',
          reportId: report?.id,
          title: report?.title,
          summary: report?.summary,
          version: report?.version,
          status: evt.type === 'report_updated' ? 'updated' : 'created'
        }]
      }))
    } else if (evt.type === 'context_updated') {
      clearTimeout(saveTimerRef.current)
      setContextText(evt.text)
    } else if (evt.type === 'usage') {
      if (isDeletedSessionEvent) return
      const usageData = {
        inputTokens: evt.inputTokens || 0,
        outputTokens: evt.outputTokens || 0,
        cacheReadInputTokens: evt.cacheReadInputTokens || 0,
        cacheCreationInputTokens: evt.cacheCreationInputTokens || 0,
        totalInputTokens: evt.totalInputTokens || 0
      }
      sessionUsageCache[sid] = usageData
      updateSessionStream(sid, prev => ({ ...prev, usage: usageData }))
    } else if (evt.type === 'done' || evt.type === 'stopped') {
      clearTimeout(slowQueryTimerRef.current)
      const shouldRetrySlowQuery = evt.type === 'stopped' && pendingSlowQueryRetryRef.current === sid && isActive
      delete sessionStreamRef.current[sid]
      setBusySessionIds(prev => {
        if (!prev.has(sid)) return prev
        const next = new Set(prev)
        next.delete(sid)
        return next
      })
      if (evt.sessionId && !sessionExists(sid)) return
      if (isActive) {
        setIsStreaming(false)
        setSlowQueryWarning(false)
        setStreamingPhase('thinking')
        setStreamingStep(0)
        setStreamingStartTime(null)
        window.api.sessionsMessages(sid, connKey).then(msgs => {
          if (activeIdRef.current !== sid) {
            if (shouldRetrySlowQuery) pendingSlowQueryRetryRef.current = null
            return
          }
          setMessages(applyChartUpdates(sid, msgs))
          setStreamingBlocks([])
          if (shouldRetrySlowQuery) {
            pendingSlowQueryRetryRef.current = null
            handleSendRef.current?.(isRedis ? SLOW_REDIS_RETRY_MESSAGE : SLOW_QUERY_RETRY_MESSAGE)
          }
        })
      }
      if ((evt.type === 'done' || !shouldRetrySlowQuery) && pendingSlowQueryRetryRef.current === sid) {
        pendingSlowQueryRetryRef.current = null
      }
    } else if (evt.type === 'error') {
      clearTimeout(slowQueryTimerRef.current)
      delete sessionStreamRef.current[sid]
      setBusySessionIds(prev => {
        if (!prev.has(sid)) return prev
        const next = new Set(prev)
        next.delete(sid)
        return next
      })
      if (evt.sessionId && !sessionExists(sid)) return
      const message = evt.error || 'The chat stream failed.'
      onError?.({ timestamp: Date.now(), code: 'CHAT_STREAM_ERROR', message })
      if (pendingSlowQueryRetryRef.current === sid) {
        pendingSlowQueryRetryRef.current = null
      }
      if (isActive) {
        window.api.sessionsMessages(sid, connKey).then(msgs => {
          if (activeIdRef.current !== sid) return
          setMessages(applyChartUpdates(sid, msgs))
          setIsStreaming(false)
          setSlowQueryWarning(false)
          setStreamingPhase('thinking')
          setStreamingStep(0)
          setStreamingStartTime(null)
          setStreamingBlocks([])
        })
      }
    }
  }, [connKey, isRedis, onError, reportModal?.id])

  useEffect(() => {
    const unsubStream = window.api.onChatStream(handleStreamEvent)
    const unsubRename = window.api.onSessionRenamed(({ sessionId, title }) => {
      setSessions(prev => {
        const next = prev.map(s => s.id === sessionId ? { ...s, title } : s)
        sessionsRef.current = next
        return next
      })
    })
    return () => { unsubStream(); unsubRename() }
  }, [handleStreamEvent])

  async function attemptReconnect({ automatic = false } = {}) {
    const scopeKey = currentConnKeyRef.current
    if (!scopeKey || reconnectAttemptRef.current) return
    const attemptId = reconnectAttemptIdRef.current + 1
    reconnectAttemptIdRef.current = attemptId
    reconnectAttemptRef.current = { id: attemptId, scopeKey, automatic }
    setReconnecting(true)
    try {
      const result = await window.api.dbReconnect()
      const isCurrent = componentMountedRef.current && reconnectAttemptRef.current?.id === attemptId && currentConnKeyRef.current === scopeKey
      if (!isCurrent) return
      if (!result?.ok) {
        setConnectionLost(true)
        return
      }
      onReconnected?.(result)
      setConnectionLost(false)
      autoReconnectScopeRef.current = null
    } catch (err) {
      const isCurrent = componentMountedRef.current && reconnectAttemptRef.current?.id === attemptId && currentConnKeyRef.current === scopeKey
      if (!isCurrent) return
      setConnectionLost(true)
    } finally {
      if (reconnectAttemptRef.current?.id === attemptId) {
        reconnectAttemptRef.current = null
        setReconnecting(false)
      }
    }
  }

  async function handleRefreshConnection() {
    if (dbUnavailable || reconnectAttemptRef.current || refreshingConnection || isStreaming) return
    setRefreshingConnection(true)
    try {
      const result = await window.api.dbReconnect()
      if (!result?.ok) {
        onError?.({
          timestamp: Date.now(),
          code: 'DB_REFRESH_ERROR',
          message: result?.error || 'Could not refresh the database connection.'
        })
        return
      }
      onReconnected?.(result)
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'DB_REFRESH_ERROR',
        message: err.message || 'Could not refresh the database connection.'
      })
    } finally {
      setRefreshingConnection(false)
    }
  }

  async function handleOpenReport(reportId) {
    if (!activeId || !connKey || !reportId) return
    try {
      const result = await window.api.reportsGet(activeId, connKey, reportId)
      if (!result?.ok) throw new Error(result?.error || 'Could not open report.')
      setSelectedReportId(reportId)
      setReportModal(result.report)
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'REPORT_OPEN_ERROR',
        message: err.message || 'Could not open report.'
      })
    }
  }

  function requestDeleteReport(report) {
    if (!report) return
    setPendingReportDelete(report)
  }

  async function confirmDeleteReport() {
    if (!pendingReportDelete || !activeId) return
    try {
      const result = await window.api.reportsDelete(activeId, connKey, pendingReportDelete.id)
      if (!result?.ok) throw new Error(result?.error || 'Could not delete report.')
      setReports(result.reports || [])
      if (selectedReportId === pendingReportDelete.id) setSelectedReportId(null)
      if (reportModal?.id === pendingReportDelete.id) setReportModal(null)
      setPendingReportDelete(null)
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'REPORT_DELETE_ERROR',
        message: err.message || 'Could not delete report.'
      })
    }
  }

  function handleReportUpdated(updatedReport, metadata) {
    const nextMeta = metadata || updatedReport
    if (!nextMeta?.id) return
    setReports(prev => prev.map(report => report.id === nextMeta.id ? { ...report, ...nextMeta } : report))
    setReportModal(updatedReport || null)
  }

  async function handleTogglePin(pointer) {
    if (!activeId || !connKey || isRedis || !pointer?.blockId) return
    const existing = pins.find(pin => pin.blockId === pointer.blockId)
    try {
      const result = existing
        ? await window.api.pinsDelete(activeId, connKey, existing.id)
        : await window.api.pinsCreate(activeId, connKey, pointer)
      if (!result?.ok) throw new Error(result?.error || 'Could not update pinned results.')
      setPins(result.pins || [])
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'PIN_RESULT_ERROR',
        message: err.message || 'Could not update pinned results.'
      })
    }
  }

  async function handleDeletePin(pin) {
    if (!pin?.id || !activeId) return
    try {
      const result = await window.api.pinsDelete(activeId, connKey, pin.id)
      if (!result?.ok) throw new Error(result?.error || 'Could not unpin result.')
      setPins(result.pins || [])
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'PIN_RESULT_ERROR',
        message: err.message || 'Could not unpin result.'
      })
    }
  }

  function handleOpenPin(pin) {
    if (!pin?.blockId) return
    setResultNavigation({ blockId: pin.blockId, nonce: Date.now() })
  }

  async function handleSend(text, sqlCheck = null) {
    if (dbUnavailable || sessionStreamRef.current[activeId]?.isStreaming) return
    let sessionId = activeId
    if (!sessionId) {
      if (!connKey) return
      const session = await window.api.sessionsCreate({ title: 'New session', scopeKey: connKey })
      if (session?.ok === false) return
      setSessions(prev => {
        const next = insertNewUnpinnedSession(prev, session)
        sessionsRef.current = next
        return next
      })
      activeIdRef.current = session.id
      setActiveId(session.id)
      setMessages([])
      setReports([])
      setPins([])
      setResultNavigation(null)
      setSelectedReportId(null)
      setReportModal(null)
      sessionId = session.id
    }

    const reportMode = isReportBuildRequest(text)
    const initialStream = {
      ...emptyStreamState(true),
      usage,
      reportMode,
      phase: reportMode ? 'building_report' : 'thinking'
    }
    sessionStreamRef.current[sessionId] = initialStream
    setBusySessionIds(prev => {
      if (prev.has(sessionId)) return prev
      const next = new Set(prev)
      next.add(sessionId)
      return next
    })
    setMessages(prev => [...prev, { role: 'user', content: text }])
    applyActiveStreamState(initialStream)

    try {
      const result = await window.api.chatSend({
        sessionId,
        scopeKey: connKey,
        message: text,
        contextText,
        contextMode,
        model: model || undefined,
        selectedReportId,
        sqlCheck
      })
      if (result?.ok === false) {
        failPendingSend(sessionId, result.error)
      }
    } catch (err) {
      failPendingSend(sessionId, err.message)
    }
  }

  function handleCheckSql(block, messageId) {
    if (!messageId || !block.id || !model || dbUnavailable || isStreaming) return
    handleSend(buildSqlDraftCheckMessage(block), { messageId, blockId: block.id })
  }

  handleSendRef.current = handleSend

  async function handleStop() {
    await window.api.chatStop()
  }

  async function handleSlowQueryStop() {
    pendingSlowQueryRetryRef.current = activeIdRef.current
    await handleStop()
  }

  const dbLabel = isGroup
    ? `${dbInfo.groupName} · ${groupedMembers.length || 0} DBs`
    : isRedis
      ? `Redis db ${dbInfo?.credentials?.database || 0} @ ${dbInfo?.credentials?.host || 'localhost'}`
    : dbType === 'd1' ? `Cloudflare D1 · ${dbInfo?.credentials?.databaseId || ''}`
    : dbInfo?.credentials
      ? `${dbInfo.credentials.database} @ ${dbInfo.credentials.host}`
      : 'Connected'
  const activeSqlTab = sqlTabs.find(tab => tab.id === activeSqlTabId) || sqlTabs[0]
  const activeSqlExecutionKey = sqlExecutionKey(connKey, activeId || '__no_session__', activeSqlTab?.id)
  const activeSqlExecutionState = getSqlExecutionState(activeSqlExecutionKey)
  const anotherManualQueryRunning = hasRunningSqlExecution(activeSqlExecutionKey)
  const selectedGroupSqlMember = isGroup
    ? groupedMembers.find(member => member.id === activeSqlExecutionState.selectedDatabaseId) || groupedMembers[0] || null
    : null

  function handleSqlExecutionStateChange(update) {
    const next = updateSqlExecutionState(activeSqlExecutionKey, update)
    if (componentMountedRef.current) setSqlExecutionRevision(revision => revision + 1)
    return next
  }

  function handleSelectedGroupSqlDatabaseChange(databaseId) {
    handleSqlExecutionStateChange({ selectedDatabaseId: databaseId })
  }

  const activeChatSettings = validateChatSettings(chatSettings)
  const showDevMenuButton = true

  return (
    <div style={styles.shell}>
      {isRedis ? (
        <RedisExplorer
          collapsed={explorerCollapsed}
          onToggle={() => setExplorerCollapsed(v => !v)}
          width={explorerWidth}
          onResizeMouseDown={handleExplorerResizeMouseDown}
          onDisconnect={handleDisconnect}
          onSwitchConnection={handleSwitchConnection}
          onRefreshConnection={handleRefreshConnection}
          refreshingConnection={refreshingConnection}
          refreshDisabled={isStreaming}
          currentScopeKey={connKey}
          dbDisabled={dbUnavailable}
        />
      ) : (
        <TableExplorer
          onImportCsv={dbType === 'd1' ? undefined : (table, refresh) => setCsvImport({ table, refresh })}
          tables={isGroup ? [] : (dbInfo?.schemaTree || [])}
          groups={isGroup ? groupedMembers : null}
          collapsed={explorerCollapsed}
          onToggle={() => setExplorerCollapsed(v => !v)}
          width={explorerWidth}
          onResizeMouseDown={handleExplorerResizeMouseDown}
          savedSqls={savedSqls}
          commands={commands}
          onInsertCommand={insertCommand}
          onEditCommand={openEditCommand}
          onDeleteCommand={setPendingCommandDelete}
          onUploadCommands={openCommandImport}
          onDownloadCommand={downloadCommands}
          onDownloadCommands={() => downloadCommands()}
          onOpenSavedSql={handleOpenSavedSql}
          onDeleteSavedSql={handleDeleteSavedSql}
          onRenameSavedSql={handleRenameSavedSql}
          onDisconnect={handleDisconnect}
          onSwitchConnection={handleSwitchConnection}
          onRefreshConnection={handleRefreshConnection}
          refreshingConnection={refreshingConnection}
          refreshDisabled={isStreaming}
          currentScopeKey={connKey}
          dbDisabled={dbUnavailable}
        />
      )}

      <div style={styles.main}>
        {/* Topbar */}
        <div style={styles.topbar} className="titlebar-drag">
          <div style={styles.topbarBrand}>
            <div style={styles.topbarLogo}>
              <img src={querylogikLogo} alt="" style={styles.topbarLogoImage} />
            </div>
            <div style={styles.topbarTitle}>QueryLogik</div>
          </div>
          <span style={styles.badge}>{dbLabel}</span>
          <div style={styles.topbarActions} className="titlebar-no-drag">
            {!isRedis && dbType !== 'd1' && <button style={{ ...styles.iconBtn, width: 'auto', padding: '0 10px', gap: 6 }} disabled={dbUnavailable} onClick={() => setCsvImport({})} title="Import CSV into a table">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 11V2m-3 3 3-3 3 3M2 10v4h12v-4" /></svg>Import
            </button>}
            <button
              style={{ ...styles.iconBtn, ...(chatSettingsOpen ? styles.iconBtnActive : {}) }}
              onClick={() => setChatSettingsOpen(v => !v)}
              title="Settings"
              aria-label="Settings"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5.95 1.4h2.1l.32 1.58c.38.13.73.33 1.04.59l1.54-.51 1.05 1.82-1.21 1.07c.04.2.06.41.06.63s-.02.43-.06.63L12 8.28l-1.05 1.82-1.54-.51c-.31.26-.66.46-1.04.59l-.32 1.58h-2.1l-.32-1.58a3.72 3.72 0 0 1-1.04-.59l-1.54.51L2 8.28l1.21-1.07a3.2 3.2 0 0 1 0-1.26L2 4.88l1.05-1.82 1.54.51c.31-.26.66-.46 1.04-.59l.32-1.58z"/>
                <circle cx="7" cy="6.58" r="1.75"/>
              </svg>
            </button>
            <button
              style={styles.iconBtn}
              onClick={onToggleTheme}
              title={themePref === 'light' ? 'Light mode' : themePref === 'dark' ? 'Dark mode' : 'System theme'}
            >
              <ThemeIcon themePref={themePref} />
            </button>
            <div style={styles.modeToggle}>
              <button
                style={{ ...styles.modeBtn, ...(showChat ? styles.modeBtnActive : {}) }}
                onClick={toggleChat}
                title="Toggle chat"
                aria-pressed={showChat}
              >Chat</button>
              {!isRedis && (
                <button
                  style={{ ...styles.modeBtn, ...(showSql ? styles.modeBtnActive : {}) }}
                  onClick={toggleSql}
                  title="Toggle SQL editor"
                  aria-pressed={showSql}
                >SQL</button>
              )}
            </div>
            {isDevMode && showDevMenuButton && (
              <div style={styles.devMenuWrap} ref={devMenuRef}>
                <button
                  type="button"
                  style={{ ...styles.devBtn, ...(devMenuOpen ? styles.devBtnActive : {}) }}
                  onClick={() => setDevMenuOpen(open => !open)}
                  title="Developer menu"
                >
                  dev
                </button>
                {devMenuOpen && (
                  <div style={styles.devMenu}>
                    <button type="button" style={{ ...styles.devMenuItem, ...(!activeId || isStreaming || exportingTranscript ? { opacity: 0.5, cursor: 'default' } : {}) }}
                      disabled={!activeId || isStreaming || exportingTranscript} onClick={handleExportTranscript}
                      title={isStreaming ? 'Wait for the response to finish' : 'Export the complete saved chat, including tool details'}>
                      {exportingTranscript ? 'Exporting transcript…' : 'Export transcript as PDF'}
                    </button>
                    <button type="button" style={styles.devMenuItem} onClick={() => { setDevMenuOpen(false); setChartGalleryOpen(true) }}>Preview chart gallery</button>
                    <button
                      type="button"
                      style={styles.devMenuItem}
                      onClick={() => {
                        setDevMenuOpen(false)
                        setDevPreviewGuidedEducation(true)
                      }}
                    >
                      Preview guided education modal
                    </button>
                    <button
                      type="button"
                      style={styles.devMenuItem}
                      onClick={() => {
                        setDevMenuOpen(false)
                        setDevPreviewIdleNotice(false)
                        setDevPreviewConnectionLost(true)
                      }}
                    >
                      Preview disconnection notice
                    </button>
                    <button type="button" style={styles.devMenuItem} onClick={() => {
                      setDevMenuOpen(false)
                      setDevPreviewConnectionLost(false)
                      setDevPreviewIdleNotice(true)
                    }}>Preview inactivity notice</button>
                    <button
                      type="button"
                      style={styles.devMenuItem}
                      onClick={() => {
                        setDevMenuOpen(false)
                        window.api.previewUpdateBanner?.()
                      }}
                    >
                      Preview update available banner
                    </button>
                    <button
                      type="button"
                      style={styles.devMenuItem}
                      onClick={() => {
                        setDevMenuOpen(false)
                        onError?.({
                          timestamp: Date.now(),
                          code: 'DEV_EXAMPLE_ERROR',
                          message: 'Example development error for testing reports. password=example-secret authorization=Bearer example-token postgresql://user:pass@localhost:5432/dev'
                        })
                      }}
                    >
                      Pop example error toast
                    </button>
                  </div>
                )}
              </div>
            )}
            <button
              style={{ ...styles.iconBtn, ...(contextOpen ? styles.iconBtnActive : {}) }}
              title="Data Rules"
              onClick={() => setContextOpen(v => !v)}
            >
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2 3h10M2 7h7M2 11h5" strokeLinecap="round"/>
              </svg>
            </button>
          </div>
        </div>

        <SessionTabs
          sessions={sessions}
          activeId={activeId}
          onSelect={loadSession}
          onNew={handleNew}
          onDelete={handleDelete}
          onRename={handleRenameSessionTab}
          onDuplicate={handleDuplicateSession}
          isSessionBusy={sessionId => busySessionIds.has(sessionId) || duplicatePendingSessionIds.has(sessionId)}
          onReorder={handleReorderSessionTabs}
          onTogglePin={handleToggleSessionTabPin}
          onCopyToGroup={isGroup ? undefined : openCopyToGroupDialog}
        />

        {copySuccessMessage && (
          <div style={styles.copySuccess}>{copySuccessMessage}</div>
        )}

        <div style={styles.body} ref={contentAreaRef}>
          {showChat && (
            <div
              className="chat-typography"
              style={{
                ...styles.chatCol,
                ...(showSql ? { width: chatWidth, flex: 'none' } : { flex: 1 }),
                ...buildChatTypographyStyle(activeChatSettings.fontSize, activeChatSettings.chartSize),
                fontFamily: resolveChatFontFamily(activeChatSettings.fontFamily)
              }}
            >
              <ChatArea
                messages={messages}
                collapseSqlQueries={activeChatSettings.collapseSqlQueries}
                streamingBlocks={streamingBlocks}
                isStreaming={isStreaming}
                streamingPhase={streamingPhase}
                streamingStep={streamingStep}
                streamingStartTime={streamingStartTime}
                onReferenceInChat={isRedis ? undefined : setSqlRef}
                onSaveSql={isRedis ? undefined : handleRequestSaveSql}
                onOpenInSql={isRedis ? undefined : handleOpenSqlDraft}
                onCheckSql={isRedis ? undefined : handleCheckSql}
                sqlCheckDisabled={isStreaming || !model || dbUnavailable}
                slowQueryWarning={slowQueryWarning}
                onSlowQueryRetry={handleSlowQueryStop}
                slowQueryLabel={isRedis ? 'operation' : 'query'}
                onOpenReport={handleOpenReport}
                showGuidedEducation={showGuidedEducation || devPreviewGuidedEducation}
                onDismissGuidedEducation={handleDismissGuidedEducation}
                activeSessionId={activeId}
                scopeKey={connKey}
                pins={pins}
                onTogglePin={isRedis ? undefined : handleTogglePin}
                resultNavigation={resultNavigation}
              />
              <ReportStrip
                reports={reports}
                pins={pins}
                selectedReportId={selectedReportId}
                onOpen={handleOpenReport}
                onDelete={requestDeleteReport}
                onOpenPin={handleOpenPin}
                onDeletePin={handleDeletePin}
              />
              <InputArea
                onSend={handleSend}
                disabled={isStreaming || !model || dbUnavailable}
                isStreaming={isStreaming}
                onStop={handleStop}
                contextMode={contextMode}
                onContextModeChange={setContextMode}
                model={model}
                onModelChange={handleModelChange}
                usage={usage}
                prefill={sqlRef}
                onClearPrefill={() => setSqlRef(null)}
                tables={mentionTables}
                showAtHint={!isRedis}
                commands={isRedis ? [] : commands}
                commandPrefill={commandPrefill}
                onCommandPrefillConsumed={nonce => setCommandPrefill(current => current?.nonce === nonce ? null : current)}
                onSaveCommand={isRedis ? undefined : openCreateCommand}
                commandScopeKey={connKey}
                draftKey={composerDraftKey}
                draftText={composerDrafts[composerDraftKey] || ''}
                onDraftTextChange={value => setComposerDrafts(prev => ({ ...prev, [composerDraftKey]: value }))}
              />
            </div>
          )}

          {showChat && showSql && !isRedis && (
            <div
              style={styles.vDrag}
              onMouseDown={() => { isDraggingVRef.current = true; document.body.style.cursor = 'col-resize' }}
            >
              {[0,1,2,3,4].map(i => <div key={i} style={styles.vDragDot} />)}
            </div>
          )}

          {showSql && !isRedis && activeSqlTab && (
            <div style={styles.sqlCol}>
              {sqlTabs.length > 1 && (
                <div style={styles.sqlTabStrip} role="tablist" aria-label="SQL tabs">
                  {sqlTabs.map(tab => (
                    <div
                      key={tab.id}
                      style={{ ...styles.sqlTab, ...(activeSqlTabId === tab.id ? styles.sqlTabActive : {}) }}
                      onClick={() => setActiveSqlTabId(tab.id)}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setActiveSqlTabId(tab.id)
                        }
                      }}
                      title={tab.label}
                      role="tab"
                      aria-selected={activeSqlTabId === tab.id}
                      tabIndex={0}
                    >
                      <span style={styles.sqlTabLabel}>{tab.label}</span>
                      {tab.id !== 'default' && (
                        <button
                          type="button"
                          style={styles.sqlTabClose}
                          onClick={e => {
                            e.stopPropagation()
                            handleCloseSqlTab(tab.id)
                          }}
                          onKeyDown={event => event.stopPropagation()}
                          aria-label={`Close ${tab.label}`}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <SqlPane
                key={activeSqlExecutionKey}
                sql={activeSqlTab.sql}
                onSqlChange={handleActiveSqlChange}
                savedSqlId={activeSqlTab.savedSqlId}
                savedSqlName={savedSqls.find(item => item.id === activeSqlTab.savedSqlId)?.name}
                isDirty={activeSqlTab.savedSqlId !== null && activeSqlTab.sql !== activeSqlTab.originalSql}
                onSaveSqlFromPane={handleRequestSaveSql}
                onOverwriteSave={() => handleOverwriteSave(activeSqlTabId)}
                dbDisabled={dbUnavailable}
                tables={isGroup ? (selectedGroupSqlMember?.schemaTree || []) : (dbInfo?.schemaTree || [])}
                dbType={isGroup ? (selectedGroupSqlMember?.dbType || 'postgres') : dbType}
                groupDatabases={isGroup ? groupedMembers : []}
                selectedDatabaseId={selectedGroupSqlMember?.id || ''}
                onSelectedDatabaseChange={handleSelectedGroupSqlDatabaseChange}
                executionState={activeSqlExecutionState}
                onExecutionStateChange={handleSqlExecutionStateChange}
                anotherQueryRunning={anotherManualQueryRunning}
              />
            </div>
          )}

          {contextOpen && (() => {
            const { context: contextSection, changelogEntries } = parseDataMd(contextText)
            return (
              <div style={{ ...styles.contextPanel, width: contextPanelWidth, minWidth: contextPanelWidth }} ref={contextPanelRef}>
                <div
                  style={styles.contextWidthHandle}
                  onMouseDown={handleContextWidthMouseDown}
                  title="Resize Data Rules panel"
                />
                <div style={styles.contextHeader}>
                  <div style={styles.contextTitle}>{isGroup ? 'Group rules' : 'Data Rules'}</div>
                  <div style={styles.contextSubtitle}>{isGroup ? 'Always applied, including cross-database lookups and matching instructions.' : 'Rules and context injected into every message.'}</div>
                </div>
                <textarea
                  style={{ ...styles.contextTextarea, height: contextEditorHeight }}
                  placeholder={isGroup ? 'Describe how these databases work together. For example: Find the customer email in Customers, then match it to Orders. Do not join by local customer IDs.' : `Describe this database for the AI, e.g.:\n\n# Surveys Database\nThis is our production surveys platform.\n\n- players table: one row per user\n- provider_postbacks: incoming reward events\n- amounts are stored in USD cents`}
                  value={contextSection}
                  onChange={e => handleContextChange(e.target.value)}
                  spellCheck={false}
                />
                {isGroup && <GroupRulesPanel key={connKey} scopeKey={connKey} disabled={busySessionIds.size > 0 || isStreaming} />}
                <div
                  style={styles.contextResizeHandle}
                  onMouseDown={handleContextSplitMouseDown}
                  title="Resize Data Rules and changelog"
                >
                  <span style={styles.contextResizeGrip} />
                </div>
                <div style={styles.changelogDivider}>
                  <span style={styles.changelogDividerLabel}>Changelog</span>
                  <span style={styles.changelogDividerCount}>{changelogEntries.length} entries</span>
                </div>
                <div style={styles.changelogList}>
                  {changelogEntries.length === 0
                    ? <div style={styles.changelogEmpty}>No entries yet. The AI will add findings here automatically.</div>
                    : sortedChangelogEntries(changelogEntries).map((entry, i) => {
                        const isSummary = entry.startsWith('### Summary')
                        return (
                          <div
                            key={`${entry}-${i}`}
                            style={{ ...styles.changelogEntryRow, ...(isSummary ? styles.changelogSummaryRow : {}) }}
                            onMouseEnter={() => setHoveredChangelogEntry(entry)}
                            onMouseLeave={() => setHoveredChangelogEntry(null)}
                          >
                            <span style={styles.changelogEntryText}>{entry}</span>
                            {hoveredChangelogEntry === entry && (
                              <button
                                style={styles.changelogDeleteBtn}
                                onClick={() => setPendingDeleteEntry(entry)}
                                title="Delete entry"
                              >
                                <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                  <path d="M2 2l6 6M8 2l-6 6"/>
                                </svg>
                              </button>
                            )}
                          </div>
                        )
                      })
                  }
                </div>
                <div style={styles.contextFooter}>
                  {contextText ? 'Auto-saved' : 'Nothing saved yet'}
                </div>
              </div>
            )
          })()}
        </div>
      </div>
      {saveSqlDialog && (
        <SaveSqlDialog
          sql={saveSqlDialog.sql}
          onCancel={() => setSaveSqlDialog(null)}
          onSave={handleConfirmSaveSql}
        />
      )}
      {commandDialog && (
        <CommandDialog
          mode={commandDialog.mode}
          command={commandDialog.command}
          initialPrompt={commandDialog.initialPrompt}
          busy={commandDialog.busy}
          error={commandDialog.error}
          onCancel={() => { if (!commandDialog.busy) setCommandDialog(null) }}
          onSubmit={saveCommand}
        />
      )}
      {commandImportDialog && (
        <CommandImportDialog
          preview={commandImportDialog.preview}
          busy={commandImportDialog.busy}
          error={commandImportDialog.error}
          result={commandImportDialog.result}
          onCancel={closeCommandImport}
          onConfirm={confirmCommandImport}
        />
      )}
      {pendingCommandDelete && (
        <ConfirmDeleteDialog
          title={`Delete /${pendingCommandDelete.name}?`}
          subtitle="This removes the command from this connection or group."
          preview={pendingCommandDelete.description || pendingCommandDelete.prompt}
          onCancel={() => setPendingCommandDelete(null)}
          onConfirm={confirmDeleteCommand}
        />
      )}
      {pendingDeleteEntry && (
        <ChangelogDeleteDialog
          entry={pendingDeleteEntry}
          onCancel={() => setPendingDeleteEntry(null)}
          onConfirm={() => handleDeleteChangelogEntry(pendingDeleteEntry)}
        />
      )}
      {pendingReportDelete && (
        <ConfirmDeleteDialog
          title="Delete report?"
          subtitle="This removes the report from this chat."
          preview={pendingReportDelete.title}
          onCancel={() => setPendingReportDelete(null)}
          onConfirm={confirmDeleteReport}
        />
      )}
      {pendingSessionDelete && (
        <ConfirmDeleteDialog
          title="Delete chat and reports?"
          subtitle={`This chat includes ${pendingSessionDelete.reportCount} report${pendingSessionDelete.reportCount === 1 ? '' : 's'}. Delete the chat and its reports?`}
          onCancel={() => setPendingSessionDelete(null)}
          onConfirm={async () => {
            const id = pendingSessionDelete.id
            setPendingSessionDelete(null)
            await performDeleteSession(id)
          }}
        />
      )}
      {csvImport && !isRedis && <CsvImportDialog key={connKey} initialTable={csvImport.table} onClose={() => setCsvImport(null)} onImported={() => csvImport.refresh?.()} />}
      {chatSettingsOpen && (
        <ChatSettingsDialog
          initialSettings={activeChatSettings}
          onCancel={() => setChatSettingsOpen(false)}
          onSave={nextSettings => {
            onChatSettingsSave?.(nextSettings)
            setChatSettingsOpen(false)
          }}
        />
      )}
      {copyDialogSessionId && (
        <CopyToGroupDialog
          groups={copyGroupConnections}
          query={copyGroupQuery}
          loading={copyGroupLoading}
          error={copyGroupError}
          copyingGroupId={copyingGroupId}
          onQueryChange={setCopyGroupQuery}
          onCancel={() => setCopyDialogSessionId(null)}
          onCopy={handleCopyToGroup}
        />
      )}
      {chartGalleryOpen && <Suspense fallback={null}><ChartGallery onClose={() => setChartGalleryOpen(false)} /></Suspense>}
      {devPreviewIdleNotice && !connectionLost && <ConnectionNotice
        message="Disconnected after a period of inactivity. Connect again whenever you’re ready."
        onDismiss={() => setDevPreviewIdleNotice(false)}
      />}
      {(connectionLost || devPreviewConnectionLost) && (
        <ConnectionNotice
          message="Your database connection has closed. Your saved chats are still available."
          onDismiss={() => setDevPreviewConnectionLost(false)}
        />
      )}
      {reportModal && (
        <ReportModal
          report={reportModal}
          sessionId={activeId}
          scopeKey={connKey}
          onClose={() => setReportModal(null)}
          onError={onError}
          onReportUpdated={handleReportUpdated}
        />
      )}
    </div>
  )
}

const styles = {
  shell: { display: 'flex', height: '100%', overflow: 'hidden', background: 'var(--color-canvas)' },
  main: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative', background: 'var(--color-background-primary)' },
  topbar: {
    height: 48, minHeight: 48,
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex', alignItems: 'center', padding: '0 18px', gap: 10,
    position: 'relative',
    background: 'var(--color-background-primary)'
  },
  topbarBrand: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    minWidth: 0
  },
  topbarLogo: {
    width: 22,
    height: 22,
    borderRadius: 6,
    overflow: 'hidden',
    flexShrink: 0,
    background: 'var(--color-accent)'
  },
  topbarLogoImage: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block'
  },
  topbarTitle: { fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)' },
  badge: { fontSize: 10, background: 'var(--color-accent-light)', color: 'var(--color-accent)', border: '0.5px solid var(--color-accent-border)', borderRadius: 20, padding: '2px 9px', marginLeft: 4 },
  topbarActions: { marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', position: 'relative', zIndex: 1 },
  modeToggle: { display: 'flex', background: 'var(--color-background-secondary)', border: '0.5px solid var(--color-border-tertiary)', borderRadius: 9, padding: 2, gap: 1 },
  modeBtn: { padding: '3px 10px', borderRadius: 7, fontSize: 11, fontWeight: 500, cursor: 'pointer', border: 'none', background: 'transparent', color: 'var(--color-text-secondary)' },
  modeBtnActive: { background: 'var(--color-accent)', color: 'white', borderRadius: 7, boxShadow: '0 1px 4px rgba(37,99,235,0.3)' },
  devMenuWrap: { position: 'relative' },
  devBtn: {
    padding: '3px 10px',
    borderRadius: 9,
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    letterSpacing: '0.02em',
    textTransform: 'lowercase'
  },
  devBtnActive: {
    background: '#fef3c7',
    borderColor: '#fcd34d',
    color: '#92400e'
  },
  devMenu: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    right: 0,
    minWidth: 220,
    padding: 4,
    borderRadius: 10,
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)',
    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
    zIndex: 20
  },
  devMenuItem: {
    display: 'block',
    width: '100%',
    padding: '8px 10px',
    border: 'none',
    borderRadius: 7,
    background: 'transparent',
    color: 'var(--color-text-primary)',
    fontSize: 11,
    fontWeight: 500,
    textAlign: 'left',
    cursor: 'pointer'
  },
  vDrag: { width: 5, flexShrink: 0, background: 'var(--color-background-secondary)', borderLeft: '0.5px solid var(--color-border-tertiary)', borderRight: '0.5px solid var(--color-border-tertiary)', cursor: 'col-resize', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, userSelect: 'none' },
  vDragDot: { width: 3, height: 3, borderRadius: '50%', background: 'var(--color-border-secondary)' },
  iconBtn: { width: 28, height: 28, border: '0.5px solid var(--color-border-tertiary)', borderRadius: 'var(--border-radius-md)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'var(--color-background-secondary)', color: 'var(--color-text-secondary)' },
  iconBtnActive: { background: 'var(--color-accent-light)', borderColor: 'var(--color-accent-border)', color: 'var(--color-accent)' },
  body: { flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' },
  chatCol: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
  sqlCol: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 },
  sqlTabStrip: {
    height: 34,
    minHeight: 34,
    display: 'flex',
    alignItems: 'flex-end',
    gap: 4,
    padding: '5px 8px 0',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    overflowX: 'auto'
  },
  sqlTab: {
    maxWidth: 170,
    height: 28,
    border: '0.5px solid transparent',
    borderBottom: 'none',
    borderRadius: 'var(--border-radius-md) var(--border-radius-md) 0 0',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'monospace',
    fontSize: 11,
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '0 8px',
    flexShrink: 0
  },
  sqlTabActive: {
    background: 'var(--color-background-primary)',
    borderColor: 'var(--color-border-tertiary)',
    color: 'var(--color-accent)'
  },
  sqlTabLabel: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  sqlTabClose: {
    width: 14,
    height: 14,
    padding: 0,
    border: 'none',
    background: 'transparent',
    borderRadius: 4,
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    cursor: 'pointer'
  },
  dialogBackdrop: {
    position: 'absolute',
    inset: 0,
    zIndex: 2000,
    background: 'rgba(15, 23, 42, 0.28)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24
  },
  dialog: {
    width: 420,
    maxWidth: '100%',
    borderRadius: 'var(--border-radius-lg)',
    border: '1px solid var(--color-glass-border)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 12
  },
  copyDialog: {
    width: 430,
    maxHeight: 'min(560px, calc(100vh - 80px))',
    overflow: 'hidden'
  },
  copyDialogSubtitle: {
    color: 'var(--color-text-secondary)',
    fontSize: 12,
    lineHeight: 1.45
  },
  dialogHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  dialogTitle: { fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 3 },
  dialogSubtitle: { fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.4 },
  dialogCloseBtn: {
    width: 24,
    height: 24,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  dialogInput: {
    height: 32,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    outline: 'none',
    padding: '0 10px',
    fontSize: 12,
    fontFamily: 'inherit'
  },
  copySuccess: {
    padding: '7px 14px',
    borderBottom: '0.5px solid var(--color-accent-border)',
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    fontSize: 12,
    fontWeight: 600,
    flexShrink: 0
  },
  copyError: {
    padding: '8px 10px',
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-error-bg)',
    color: 'var(--color-error-text)',
    fontSize: 12,
    lineHeight: 1.4
  },
  copySearchRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '6px 8px',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)'
  },
  copySearchIcon: {
    flexShrink: 0,
    color: 'var(--color-text-tertiary)'
  },
  copySearchInput: {
    minWidth: 0,
    flex: 1,
    border: 'none',
    outline: 'none',
    background: 'transparent',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontFamily: 'inherit'
  },
  copySearchClear: {
    width: 18,
    height: 18,
    border: 'none',
    borderRadius: 5,
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0
  },
  copyEmpty: {
    padding: 8,
    color: 'var(--color-text-tertiary)',
    fontSize: 12,
    lineHeight: 1.45
  },
  copyList: {
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    paddingRight: 2
  },
  copyItem: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '9px 10px',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'inherit'
  },
  copyGroupIcon: {
    width: 27,
    height: 27,
    borderRadius: 'var(--border-radius-sm)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    border: '0.5px solid var(--color-accent-border)'
  },
  copyItemBody: {
    minWidth: 0,
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 3
  },
  copyItemName: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 12,
    fontWeight: 700,
    color: 'var(--color-text-primary)'
  },
  copyItemMeta: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 11,
    color: 'var(--color-text-secondary)'
  },
  copyItemAction: {
    flexShrink: 0,
    fontSize: 10,
    fontWeight: 700,
    color: 'var(--color-accent)'
  },
  dialogPreview: {
    maxHeight: 130,
    overflow: 'auto',
    margin: 0,
    padding: 10,
    borderRadius: 'var(--border-radius-md)',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-code-bg)',
    color: 'var(--color-code-text)',
    fontSize: 11,
    lineHeight: 1.55,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word'
  },
  dialogActions: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
  dialogCancelBtn: {
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    padding: '5px 11px',
    fontSize: 11,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer'
  },
  dialogSaveBtn: {
    border: '0.5px solid #2563eb',
    background: '#2563eb',
    borderRadius: 'var(--border-radius-sm)',
    padding: '5px 12px',
    fontSize: 11,
    fontWeight: 600,
    color: '#fff',
    cursor: 'pointer'
  },
  dialogSaveBtnDisabled: {
    borderColor: 'var(--color-border-secondary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-tertiary)',
    cursor: 'default'
  },
  connectionLostError: {
    marginTop: 12,
    padding: '8px 10px',
    borderRadius: 8,
    background: 'var(--color-background-secondary)',
    border: '0.5px solid var(--color-border-tertiary)',
    color: '#dc2626',
    fontSize: 11,
    lineHeight: 1.45
  },
  connectionLostTitle: { fontSize: 16, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 3 },
  connectionLostSubtitle: { fontSize: 14, color: 'var(--color-text-primary)', lineHeight: 1.4 },
  contextPanel: {
    width: 300, minWidth: 300,
    borderLeft: '0.5px solid var(--color-border-tertiary)',
    display: 'flex', flexDirection: 'column',
    background: 'var(--color-background-secondary)',
    position: 'relative'
  },
  contextWidthHandle: {
    position: 'absolute',
    top: 0,
    left: -3,
    bottom: 0,
    width: 6,
    cursor: 'col-resize',
    zIndex: 2
  },
  contextHeader: { padding: '16px 16px 12px', borderBottom: '0.5px solid var(--color-border-tertiary)' },
  contextTitle: { fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 4 },
  contextSubtitle: { fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.5 },
  contextTextarea: {
    minHeight: 100, resize: 'none', border: 'none', outline: 'none',
    padding: '14px 16px',
    fontSize: 12, fontFamily: 'monospace', lineHeight: 1.65,
    color: 'var(--color-text-primary)',
    background: 'transparent'
  },
  contextResizeHandle: {
    height: 10,
    flexShrink: 0,
    cursor: 'row-resize',
    borderTop: '0.5px solid var(--color-border-tertiary)',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  contextResizeGrip: {
    width: 34,
    height: 2,
    borderRadius: 999,
    background: 'var(--color-border-secondary)'
  },
  changelogDivider: {
    padding: '8px 16px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    background: 'var(--color-background-secondary)'
  },
  changelogDividerLabel: { fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' },
  changelogDividerCount: { fontSize: 10, color: 'var(--color-text-tertiary)' },
  changelogList: {
    flex: 1,
    minHeight: 80,
    overflowY: 'auto',
    padding: '10px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: 6
  },
  changelogEntryRow: {
    fontSize: 11,
    lineHeight: 1.55,
    color: 'var(--color-text-primary)',
    padding: '6px 8px',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-tertiary)',
    fontFamily: 'monospace',
    display: 'flex',
    alignItems: 'flex-start',
    gap: 6
  },
  changelogSummaryRow: {
    color: 'var(--color-text-secondary)',
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)'
  },
  changelogEntryText: {
    flex: 1,
    overflowWrap: 'anywhere',
    wordBreak: 'break-word'
  },
  changelogDeleteBtn: {
    flexShrink: 0,
    width: 16,
    height: 16,
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-tertiary)',
    cursor: 'pointer',
    padding: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 3,
    marginTop: 1
  },
  changelogDeleteConfirmBtn: {
    border: '0.5px solid #dc2626',
    background: '#dc2626',
    borderRadius: 'var(--border-radius-sm)',
    padding: '5px 12px',
    fontSize: 11,
    color: 'white',
    cursor: 'pointer'
  },
  changelogEmpty: { fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.5, padding: '4px 0' },
  contextFooter: { padding: '8px 16px', fontSize: 10, color: 'var(--color-text-tertiary)', borderTop: '0.5px solid var(--color-border-tertiary)' }
}
