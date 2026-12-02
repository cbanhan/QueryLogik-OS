import { useEffect, useMemo, useState } from 'react'

function RedisIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M2 4.2 7 2l5 2.2-5 2.2L2 4.2z"/>
      <path d="m2 6.7 5 2.2 5-2.2"/>
      <path d="m2 9.2 5 2.2 5-2.2"/>
    </svg>
  )
}

function valuePreview(result) {
  if (!result) return ''
  if (result.exists === false) return 'Key does not exist.'
  if (result.type === 'string') return result.value || ''
  if (Array.isArray(result.value)) {
    return JSON.stringify(result.value.slice(0, 24), null, 2)
  }
  return JSON.stringify(result.value, null, 2)
}

function SwitchConnectionModal({ currentScopeKey, onClose, onSwitchConnection }) {
  const [connections, setConnections] = useState([])
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const filtered = connections.filter(conn => {
    if (!q) return true
    return [conn.name, conn.type, conn.host, conn.database, conn.filePath]
      .filter(Boolean)
      .some(value => String(value).toLowerCase().includes(q))
  })

  useEffect(() => {
    let cancelled = false
    window.api.connectionsList().then(list => {
      if (!cancelled) setConnections(Array.isArray(list) ? list : [])
    })
    return () => { cancelled = true }
  }, [])

  return (
    <div style={styles.modalBackdrop} onMouseDown={onClose}>
      <div style={styles.modal} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.modalHeader}>
          <div>
            <div style={styles.modalTitle}>Switch connection</div>
            <div style={styles.modalSubtitle}>Choose a saved connection or group.</div>
          </div>
          <button style={styles.iconBtn} onClick={onClose} aria-label="Close switcher">x</button>
        </div>
        <input
          style={styles.input}
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search connections..."
        />
        <div style={styles.switchList}>
          {filtered.map(conn => {
            const scope = conn.type === 'group' ? `group:${conn.id}` : `connection:${conn.id}`
            const active = scope === currentScopeKey
            return (
              <button
                key={conn.id}
                style={{ ...styles.switchItem, ...(active ? styles.switchItemActive : {}) }}
                onClick={() => {
                  if (!active) onSwitchConnection?.(conn)
                  onClose()
                }}
              >
                <span style={styles.switchName}>{conn.name || conn.database || conn.host || 'Saved connection'}</span>
                <span style={styles.switchMeta}>{conn.type || 'postgres'}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default function RedisExplorer({
  collapsed,
  onToggle,
  width,
  onResizeMouseDown,
  onDisconnect,
  onSwitchConnection,
  onRefreshConnection,
  refreshingConnection,
  refreshDisabled,
  currentScopeKey,
  dbDisabled
}) {
  const [pattern, setPattern] = useState('*')
  const [keysResult, setKeysResult] = useState(null)
  const [selectedKey, setSelectedKey] = useState('')
  const [keyResult, setKeyResult] = useState(null)
  const [loadingKeys, setLoadingKeys] = useState(false)
  const [loadingValue, setLoadingValue] = useState(false)
  const [error, setError] = useState('')
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const keys = keysResult?.keys || []
  const preview = useMemo(() => valuePreview(keyResult), [keyResult])
  const refreshUnavailable = refreshDisabled || dbDisabled || refreshingConnection
  const refreshTitle = refreshingConnection
    ? 'Refreshing Redis connection...'
    : refreshDisabled
      ? 'Stop the current chat before refreshing'
      : dbDisabled
        ? 'Reconnect before refreshing'
        : 'Refresh Redis connection'

  async function scan(nextPattern = pattern) {
    if (dbDisabled) return
    setLoadingKeys(true)
    setError('')
    try {
      const result = await window.api.redisKeys({ pattern: nextPattern || '*', count: 200 })
      if (!result?.ok) throw new Error(result?.error || 'Could not scan Redis keys.')
      setKeysResult(result)
    } catch (err) {
      setError(err.message || 'Could not scan Redis keys.')
    } finally {
      setLoadingKeys(false)
    }
  }

  async function inspectKey(key) {
    if (!key || dbDisabled) return
    setSelectedKey(key)
    setLoadingValue(true)
    setError('')
    try {
      const result = await window.api.redisGet(key)
      if (!result?.ok) throw new Error(result?.error || 'Could not inspect Redis key.')
      setKeyResult(result)
    } catch (err) {
      setError(err.message || 'Could not inspect Redis key.')
    } finally {
      setLoadingValue(false)
    }
  }

  useEffect(() => {
    scan('*')
  }, [])

  if (collapsed) {
    return (
      <div style={{ ...styles.sidebar, ...styles.sidebarCollapsed }}>
        <div style={styles.header}>
          <div style={styles.headerRow}>
            <button
              className="titlebar-no-drag"
              style={{ ...styles.collapseBtn, ...styles.collapseBtnCollapsed }}
              onClick={onToggle}
              title="Show sidebar"
              aria-label="Show sidebar"
            >
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M5 3l4 4-4 4" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          </div>
          <div style={styles.collapsedActionStack}>
            <button className="titlebar-no-drag" type="button" style={styles.disconnectBtnCollapsed} onClick={onDisconnect} title="Disconnect" aria-label="Disconnect">
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
              </svg>
            </button>
            <button className="titlebar-no-drag" type="button" style={styles.switchBtnCollapsed} onClick={() => setSwitcherOpen(true)} title="Switch connection" aria-label="Switch connection">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4h8M9 2l2 2-2 2"/>
                <path d="M11 10H3M5 8l-2 2 2 2"/>
              </svg>
            </button>
            <button className="titlebar-no-drag" type="button" style={{ ...styles.refreshBtnCollapsed, ...(refreshUnavailable ? styles.actionBtnDisabled : {}) }} onClick={refreshUnavailable ? undefined : onRefreshConnection} disabled={refreshUnavailable} title={refreshTitle} aria-label="Refresh Redis keys">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11.2 5.2A4.5 4.5 0 0 0 3.4 3.8L2.2 5"/>
                <path d="M2.2 2.2V5h2.8"/>
                <path d="M2.8 8.8a4.5 4.5 0 0 0 7.8 1.4l1.2-1.2"/>
                <path d="M11.8 11.8V9H9"/>
              </svg>
            </button>
          </div>
        </div>
        <div style={styles.collapsedIcon} title="Redis Keys">
          <RedisIcon />
        </div>
        {switcherOpen && (
          <SwitchConnectionModal
            currentScopeKey={currentScopeKey}
            onClose={() => setSwitcherOpen(false)}
            onSwitchConnection={onSwitchConnection}
          />
        )}
      </div>
    )
  }

  return (
    <aside style={{ ...styles.sidebar, width, minWidth: width }}>
      <div style={styles.header}>
        <div style={styles.headerRow}>
          <div style={styles.brandRow}>
            <button className="titlebar-no-drag" type="button" style={styles.disconnectBtn} onClick={onDisconnect} title="Disconnect" aria-label="Disconnect">
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
              </svg>
            </button>
            <button className="titlebar-no-drag" type="button" style={styles.switchBtn} onClick={() => setSwitcherOpen(true)} title="Switch connection" aria-label="Switch connection">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4h8M9 2l2 2-2 2"/>
                <path d="M11 10H3M5 8l-2 2 2 2"/>
              </svg>
            </button>
            <button className="titlebar-no-drag" type="button" style={{ ...styles.refreshBtn, ...(refreshUnavailable ? styles.actionBtnDisabled : {}) }} onClick={refreshUnavailable ? undefined : onRefreshConnection} disabled={refreshUnavailable} title={refreshTitle} aria-label="Refresh Redis keys">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11.2 5.2A4.5 4.5 0 0 0 3.4 3.8L2.2 5"/>
                <path d="M2.2 2.2V5h2.8"/>
                <path d="M2.8 8.8a4.5 4.5 0 0 0 7.8 1.4l1.2-1.2"/>
                <path d="M11.8 11.8V9H9"/>
              </svg>
            </button>
          </div>
          <button className="titlebar-no-drag" style={styles.collapseBtn} onClick={onToggle} title="Hide sidebar" aria-label="Hide sidebar">
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M9 3L5 7l4 4" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
        </div>
        <div style={styles.redisTitleRow}>
          <span style={styles.redisBadge}><RedisIcon /></span>
          <div>
            <div style={styles.title}>Redis Keys</div>
            <div style={styles.subtitle}>SCAN-backed key browser</div>
          </div>
        </div>
      </div>

      <form
        style={styles.searchForm}
        onSubmit={e => {
          e.preventDefault()
          scan(pattern)
        }}
      >
        <input
          style={styles.input}
          value={pattern}
          onChange={e => setPattern(e.target.value)}
          placeholder="key pattern, e.g. user:*"
          disabled={dbDisabled}
        />
        <button style={styles.scanBtn} type="submit" disabled={loadingKeys || dbDisabled}>
          {loadingKeys ? 'Scanning' : 'Scan'}
        </button>
      </form>

      {error && <div style={styles.error}>{error}</div>}
      {keysResult?.truncated && <div style={styles.note}>Showing first 1,000 matches. Use a narrower pattern for more precision.</div>}

      <div style={styles.keyList}>
        {keys.length === 0 && !loadingKeys && (
          <div style={styles.empty}>No keys loaded.</div>
        )}
        {keys.map(key => (
          <button
            key={key}
            style={{ ...styles.keyRow, ...(selectedKey === key ? styles.keyRowActive : {}) }}
            onClick={() => inspectKey(key)}
            title={key}
          >
            <span style={styles.keyName}>{key}</span>
          </button>
        ))}
      </div>

      <div style={styles.valuePanel}>
        <div style={styles.valueHeader}>
          <span>{selectedKey || 'Selected key'}</span>
          {keyResult?.type && <span style={styles.typeBadge}>{keyResult.type}</span>}
        </div>
        {loadingValue ? (
          <div style={styles.empty}>Loading value...</div>
        ) : keyResult ? (
          <>
            <div style={styles.metaLine}>
              TTL: {keyResult.ttl == null || keyResult.ttl < 0 ? 'none' : `${keyResult.ttl}s`}
              {Number.isFinite(keyResult.length) ? ` · ${keyResult.length} item${keyResult.length === 1 ? '' : 's'}` : ''}
              {keyResult.truncated ? ' · preview truncated' : ''}
            </div>
            <pre style={styles.valuePreview}>{preview}</pre>
          </>
        ) : (
          <div style={styles.empty}>Select a key to inspect its value.</div>
        )}
      </div>

      <div style={styles.resizeHandle} onMouseDown={onResizeMouseDown} />
      {switcherOpen && (
        <SwitchConnectionModal
          currentScopeKey={currentScopeKey}
          onClose={() => setSwitcherOpen(false)}
          onSwitchConnection={onSwitchConnection}
        />
      )}
    </aside>
  )
}

const styles = {
  sidebar: {
    position: 'relative',
    height: '100%',
    background: 'var(--color-background-secondary)',
    borderRight: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    color: 'var(--color-text-primary)',
    transition: 'width 0.16s ease, min-width 0.16s ease'
  },
  sidebarCollapsed: {
    width: 44,
    minWidth: 44
  },
  header: { padding: '0 10px 10px', borderBottom: '0.5px solid var(--color-border-tertiary)' },
  headerRow: { display: 'flex', alignItems: 'center', gap: 8 },
  brandRow: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 },
  redisTitleRow: { display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, marginTop: 10 },
  redisBadge: { width: 26, height: 26, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#dc2626', background: 'rgba(220,38,38,0.08)', border: '0.5px solid rgba(220,38,38,0.22)' },
  title: { fontSize: 13, fontWeight: 700 },
  subtitle: { fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 },
  iconBtn: { border: '0.5px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', color: 'var(--color-text-secondary)', borderRadius: 6, height: 24, minWidth: 24, cursor: 'pointer' },
  collapseBtn: {
    width: 26,
    height: 26,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  collapseBtnCollapsed: { margin: '0 auto' },
  disconnectBtn: {
    width: 26,
    height: 26,
    border: '1px solid #b91c1c',
    borderRadius: 'var(--border-radius-md)',
    background: '#dc2626',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    boxShadow: '0 2px 8px rgba(220,38,38,0.32)'
  },
  switchBtn: {
    width: 26,
    height: 26,
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  refreshBtn: {
    width: 26,
    height: 26,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  actionBtnDisabled: { opacity: 0.45, cursor: 'not-allowed' },
  collapsedActionStack: { display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', marginTop: 10 },
  disconnectBtnCollapsed: {
    width: 28,
    height: 28,
    border: '1px solid #b91c1c',
    borderRadius: 'var(--border-radius-md)',
    background: '#dc2626',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(220,38,38,0.32)'
  },
  switchBtnCollapsed: {
    width: 28,
    height: 28,
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  refreshBtnCollapsed: {
    width: 28,
    height: 28,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  collapsedIcon: { margin: '12px auto', width: 28, height: 28, borderRadius: 'var(--border-radius-md)', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  searchForm: { display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, padding: 10 },
  input: { width: '100%', minWidth: 0, boxSizing: 'border-box', border: '0.5px solid var(--color-border-secondary)', borderRadius: 7, padding: '7px 9px', background: 'var(--color-background-primary)', color: 'var(--color-text-primary)', fontSize: 12, fontFamily: 'inherit' },
  scanBtn: { border: 'none', borderRadius: 7, padding: '0 10px', background: 'var(--color-accent)', color: 'white', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  error: { margin: '0 10px 8px', color: '#dc2626', fontSize: 12, lineHeight: 1.35 },
  note: { margin: '0 10px 8px', color: 'var(--color-text-tertiary)', fontSize: 11, lineHeight: 1.35 },
  keyList: { flex: '1 1 40%', overflowY: 'auto', padding: '0 8px 8px', minHeight: 120 },
  keyRow: { width: '100%', textAlign: 'left', border: 'none', borderRadius: 6, padding: '6px 8px', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer', fontFamily: 'monospace', fontSize: 12 },
  keyRowActive: { background: 'var(--color-accent-light)', color: 'var(--color-accent)' },
  keyName: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  empty: { padding: 10, color: 'var(--color-text-tertiary)', fontSize: 12, lineHeight: 1.4 },
  valuePanel: { flex: '0 0 38%', borderTop: '1px solid var(--color-border-tertiary)', minHeight: 170, display: 'flex', flexDirection: 'column' },
  valueHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', fontSize: 12, fontWeight: 700, borderBottom: '1px solid var(--color-border-tertiary)', overflow: 'hidden' },
  typeBadge: { fontSize: 10, fontWeight: 700, borderRadius: 999, padding: '2px 6px', color: '#dc2626', background: 'rgba(220,38,38,0.08)' },
  metaLine: { padding: '7px 10px 0', fontSize: 11, color: 'var(--color-text-tertiary)' },
  valuePreview: { flex: 1, margin: 0, padding: 10, overflow: 'auto', fontSize: 11, lineHeight: 1.45, color: 'var(--color-text-primary)', background: 'transparent', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  resizeHandle: { position: 'absolute', top: 0, right: -3, width: 6, height: '100%', cursor: 'col-resize' },
  modalBackdrop: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.32)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  modal: { width: 420, maxHeight: 520, background: 'var(--color-background-primary)', border: '1px solid var(--color-border-secondary)', borderRadius: 8, boxShadow: 'var(--shadow-island-lg)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 },
  modalHeader: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  modalTitle: { fontSize: 15, fontWeight: 700 },
  modalSubtitle: { fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 3 },
  switchList: { overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 },
  switchItem: { border: '0.5px solid var(--color-border-secondary)', borderRadius: 7, padding: '8px 10px', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, cursor: 'pointer' },
  switchItemActive: { borderColor: 'var(--color-accent)', background: 'var(--color-accent-light)' },
  switchName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 600 },
  switchMeta: { fontSize: 11, color: 'var(--color-text-tertiary)', flex: 'none' }
}
