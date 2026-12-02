import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import ConnectionScreen from './components/ConnectionScreen'
import ChatShell from './components/ChatShell'
import SchemaPlanner from './components/SchemaPlanner'
import ErrorToast from './components/ErrorToast'
import ConnectionNotice from './components/ConnectionNotice'
import UpdateBanner from './components/UpdateBanner'
import VersionLabel from './components/VersionLabel'
import { loadChatSettings, saveChatSettings } from './chatTypography'
import querylogikLogo from './assets/querylogik-logo.png'
import { DEFAULT_MODEL_ID } from '../../shared/modelCatalog.mjs'

import { createInactivityTracker } from './utils/inactivity.mjs'

function getSystemTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function normalizeErrorMessage(value) {
  if (typeof value === 'string') return value
  if (value?.message && typeof value.message === 'string') return value.message
  return 'An unexpected error occurred.'
}

function isResizeObserverDiagnostic(value) {
  return /^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)\.?$/i.test(
    normalizeErrorMessage(value).trim()
  )
}

function sanitizeErrorMessage(value) {
  return normalizeErrorMessage(value)
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, '[REDACTED_API_KEY]')
    .replace(/\bQLGK-[A-Za-z0-9_-]+/g, '[REDACTED_LICENSE_KEY]')
    .replace(/\b(?:postgres(?:ql)?|redshift|mysql|rediss?):\/\/[^\s"'<>]+/gi, '[REDACTED_CONNECTION_STRING]')
    .replace(/\b(password|passwordEncrypted)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;})\]]+)/gi, '$1=[REDACTED]')
    .replace(/\b(authorization)\s*[:=]\s*(bearer\s+)?("[^"]*"|'[^']*'|[^\s,;})\]]+)/gi, '$1=[REDACTED]')
}

function normalizeErrorEntry(entry) {
  return {
    timestamp: entry?.timestamp || Date.now(),
    code: typeof entry?.code === 'string' && entry.code.trim() ? entry.code.trim() : 'UNKNOWN_ERROR',
    message: sanitizeErrorMessage(entry?.message)
  }
}

function buildRuntimeCredentials(connection) {
  if (connection?.type === 'sqlite') {
    return {
      filePath: connection.filePath,
      dbType: 'sqlite',
      connectionId: connection.id
    }
  }

  const credentials = {
    ...connection,
    dbType: connection.type || 'postgres',
    connectionId: connection.id
  }

  if (connection.connectionStringMode && connection.connectionString) {
    try {
      const url = new URL(connection.connectionString)
      url.hostname = connection.host || url.hostname || 'localhost'
      url.port = String(connection.port || url.port || (connection.type === 'redis' ? '6379' : connection.type === 'mysql' ? '3306' : connection.type === 'redshift' ? '5439' : '5432'))
      url.pathname = `/${connection.database || url.pathname.replace(/^\//, '') || ''}`
      url.username = connection.user || ''
      url.password = connection.password || ''
      return { ...credentials, connectionString: url.toString() }
    } catch {
      const { connectionString: _drop, ...rest } = credentials
      return rest
    }
  }

  return credentials
}

function AppFrame({ children }) {
  return (
    <div style={styles.appFrame}>
      <div style={styles.macTitlebar} className="titlebar-drag" />
      <div style={styles.appContent}>
        {children}
      </div>
    </div>
  )
}

function LaunchScreen() {
  return (
    <div className="launch-screen">
      <img className="launch-logo" src={querylogikLogo} alt="QueryLogik" />
    </div>
  )
}

export default function App() {
  const connectionEpoch = useRef(0)
  const [screen, setScreen] = useState('connection')
  const [dbInfo, setDbInfo] = useState(null)
  const [activeSchemaPlan, setActiveSchemaPlan] = useState(null)
  const [schemaPlanModel, setSchemaPlanModel] = useState(DEFAULT_MODEL_ID)
  const [apiKey, setApiKey] = useState('')
  const [startupReady, setStartupReady] = useState(false)
  const [themePref, setThemePref] = useState(() => localStorage.getItem('querylogik-theme') || 'system')
  const [chatSettings, setChatSettings] = useState(() => loadChatSettings())
  const [idleNotice, setIdleNotice] = useState(false)
  const [toastQueue, setToastQueue] = useState([])
  const activeToast = toastQueue[0] || null

  useEffect(() => {
    let cancelled = false

    async function loadStartupState() {
      try {
        const apiKeyResult = await window.api.getApiKey()
        if (!cancelled && apiKeyResult) setApiKey(apiKeyResult)
      } catch {
        // The connection screen remains usable so the user can add the key again.
      } finally {
        if (!cancelled) setStartupReady(true)
      }
    }

    loadStartupState()
    return () => {
      cancelled = true
    }
  }, [])

  const showErrorToast = useCallback((entry) => {
    setToastQueue(prev => [...prev, normalizeErrorEntry(entry)])
  }, [])

  const dismissErrorToast = useCallback(() => {
    setToastQueue(prev => prev.slice(1))
  }, [])

  useEffect(() => {
    function handleRuntimeError(event) {
      if (isResizeObserverDiagnostic(event.message)) {
        event.preventDefault()
        return
      }
      showErrorToast({
        timestamp: Date.now(),
        code: 'RENDERER_ERROR',
        message: event.message
      })
    }

    function handleUnhandledRejection(event) {
      showErrorToast({
        timestamp: Date.now(),
        code: 'RENDERER_UNHANDLED_REJECTION',
        message: normalizeErrorMessage(event.reason)
      })
    }

    window.addEventListener('error', handleRuntimeError)
    window.addEventListener('unhandledrejection', handleUnhandledRejection)
    return () => {
      window.removeEventListener('error', handleRuntimeError)
      window.removeEventListener('unhandledrejection', handleUnhandledRejection)
    }
  }, [showErrorToast])

  useLayoutEffect(() => {
    localStorage.setItem('querylogik-theme', themePref)
    const resolved = themePref === 'system' ? getSystemTheme() : themePref
    document.documentElement.setAttribute('data-theme', resolved)

    if (themePref === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const handler = e => document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light')
      mq.addEventListener('change', handler)
      return () => mq.removeEventListener('change', handler)
    }
  }, [themePref])

  function cycleTheme() {
    setThemePref(prev => prev === 'light' ? 'dark' : prev === 'dark' ? 'system' : 'light')
  }

  function handleChatSettingsSave(nextSettings) {
    setChatSettings(saveChatSettings(nextSettings))
  }

  function handleConnected(result) {
    setIdleNotice(false)
    connectionEpoch.current += 1
    if (result.isGroup) {
      setDbInfo({
        isGroup: true,
        groupId: result.groupId,
        groupName: result.groupName,
        members: result.members || []
      })
    } else {
      const { credentials, schema, schemaTree } = result
      setDbInfo({ connectionId: result.connectionId, credentials, schema, schemaTree: schemaTree || [] })
    }
    setScreen('chat')
  }

  function handleOpenSchemaPlan(plan) {
    if (!plan?.id) return
    setActiveSchemaPlan(plan)
    setScreen('schema-plan')
  }

  function handleCloseSchemaPlan() {
    setActiveSchemaPlan(null)
    setScreen('connection')
  }

  function handleReconnected(result) {
    if (result.isGroup) {
      setDbInfo(prev => ({
        ...prev,
        groupId: result.groupId || prev?.groupId,
        groupName: result.groupName || prev?.groupName,
        members: result.members || prev?.members || []
      }))
      return
    }
    setDbInfo(prev => ({
      ...prev,
      schema: result.schema ?? prev?.schema,
      schemaTree: result.schemaTree ?? prev?.schemaTree ?? []
    }))
  }

  async function handleDisconnect() {
    const epoch = ++connectionEpoch.current
    await window.api.dbDisconnect()
    if (epoch !== connectionEpoch.current) return false
    setDbInfo(null)
    setScreen('connection')
    return true
  }

  const connectionIdentity = dbInfo?.isGroup ? `group:${dbInfo.groupId}` : dbInfo?.connectionId
  useEffect(() => {
    if (screen !== 'chat' || !chatSettings.idleTimeoutEnabled) return
    const tracker = createInactivityTracker(() => {
      handleDisconnect().then(disconnected => {
        if (disconnected) setIdleNotice(Date.now())
      }).catch(error => showErrorToast({ code: 'DISCONNECT_ERROR', message: error.message }))
    }, Date.now, chatSettings.idleTimeoutMinutes * 60 * 1000)
    const activity = () => tracker.activity()
    const check = () => tracker.check()
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']
    events.forEach(event => window.addEventListener(event, activity, { passive: true, capture: true }))
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, 1000)
    return () => {
      clearInterval(timer)
      events.forEach(event => window.removeEventListener(event, activity, true))
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [screen, connectionIdentity, showErrorToast, chatSettings.idleTimeoutEnabled, chatSettings.idleTimeoutMinutes])

  async function handleSwitchConnection(connection) {
    const epoch = ++connectionEpoch.current
    try {
      if (!connection?.id) return { ok: false, error: 'Saved connection not found' }

      if (connection.type === 'group') {
        const result = await window.api.dbConnectGroup(connection.id)
        if (!result?.ok) {
          showErrorToast({ timestamp: Date.now(), code: 'SWITCH_CONNECTION_ERROR', message: result?.error || 'Could not switch connection.' })
          return { ok: false, error: result?.error || 'Could not switch connection.' }
        }
        if (epoch !== connectionEpoch.current) return { ok: false, error: 'Connection switch canceled.' }
        handleConnected(result)
        return { ok: true }
      }

      const result = await window.api.dbConnect(buildRuntimeCredentials(connection))
      if (!result?.ok) {
        showErrorToast({ timestamp: Date.now(), code: 'SWITCH_CONNECTION_ERROR', message: result?.error || 'Could not switch connection.' })
        return { ok: false, error: result?.error || 'Could not switch connection.' }
      }

      if (epoch !== connectionEpoch.current) return { ok: false, error: 'Connection switch canceled.' }
      const scopeResult = await window.api.activeScopeSet(`connection:${connection.id}`)
      if (!scopeResult?.ok) {
        showErrorToast({ timestamp: Date.now(), code: 'SWITCH_CONNECTION_ERROR', message: scopeResult?.error || 'Could not activate connection scope.' })
        return { ok: false, error: scopeResult?.error || 'Could not activate connection scope.' }
      }

      if (epoch !== connectionEpoch.current) return { ok: false, error: 'Connection switch canceled.' }
      handleConnected({
        connectionId: connection.id,
        credentials: connection,
        schema: result.schema,
        schemaTree: result.schemaTree || []
      })
      return { ok: true }
    } catch (err) {
      const message = err.message || 'Could not switch connection.'
      showErrorToast({ timestamp: Date.now(), code: 'SWITCH_CONNECTION_ERROR', message })
      return { ok: false, error: message }
    }
  }

  if (!startupReady) {
    return <LaunchScreen />
  }

  if (screen === 'connection') {
    return (
      <>
        <AppFrame>
          <ConnectionScreen
            apiKey={apiKey}
            onApiKeyChange={setApiKey}
            onConnected={handleConnected}
            themePref={themePref}
            onToggleTheme={cycleTheme}
            onError={showErrorToast}
            onOpenSchemaPlan={handleOpenSchemaPlan}
            onPreviewNotice={() => setIdleNotice(Date.now())}
          />
        </AppFrame>
        <VersionLabel />
        {idleNotice && <ConnectionNotice key={idleNotice} message="Disconnected after a period of inactivity. Connect again whenever you’re ready." onDismiss={() => setIdleNotice(false)} />}
        <UpdateBanner bottomOffset={activeToast ? 240 : 24} />
        {activeToast && <ErrorToast entry={activeToast} onDismiss={dismissErrorToast} />}
      </>
    )
  }

  if (screen === 'schema-plan' && activeSchemaPlan) {
    return (
      <>
        <AppFrame>
          <SchemaPlanner
            connKey={activeSchemaPlan.id}
            scopeKeyPrefix="schemaPlan"
            title={activeSchemaPlan.name || 'Schema Planner'}
            schemaTree={[]}
            model={schemaPlanModel}
            onModelChange={setSchemaPlanModel}
            onBack={handleCloseSchemaPlan}
            onError={showErrorToast}
          />
        </AppFrame>
        <UpdateBanner bottomOffset={activeToast ? 240 : 24} />
        {activeToast && <ErrorToast entry={activeToast} onDismiss={dismissErrorToast} />}
      </>
    )
  }

  return (
    <>
      <AppFrame>
        <ChatShell
          dbInfo={dbInfo}
          onDisconnect={handleDisconnect}
          onSwitchConnection={handleSwitchConnection}
          onReconnected={handleReconnected}
          themePref={themePref}
          onToggleTheme={cycleTheme}
          onError={showErrorToast}
          chatSettings={chatSettings}
          onChatSettingsSave={handleChatSettingsSave}
        />
      </AppFrame>
      <UpdateBanner bottomOffset={activeToast ? 240 : 24} />
      {activeToast && <ErrorToast entry={activeToast} onDismiss={dismissErrorToast} />}
    </>
  )
}

const styles = {
  appFrame: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    background: 'var(--color-canvas)'
  },
  macTitlebar: {
    height: 32,
    minHeight: 32,
    flexShrink: 0,
    background: 'var(--color-canvas)'
  },
  appContent: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden'
  }
}
