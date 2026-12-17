import { connectionTls, connectionUrlFields } from '../../../shared/connectionSecurity.mjs'
import { D1_HELP } from '../../../shared/d1Help.mjs'
import ConnectionDevMenu from './ConnectionDevMenu'
import VersionLabel from './VersionLabel'
import ConnectionProfileDownloadDialog from './ConnectionProfileDownloadDialog'
import { useState, useEffect, useRef } from 'react'
import querylogikLogo from '../assets/querylogik-logo.png'
import postgresLogo from '../assets/postgres.png'
import redshiftLogo from '../assets/redshift.png'
import mysqlLogo from '../assets/mysql.png'
import d1Logo from '../assets/d1.png'
import sqliteLogo from '../assets/sqlite.png'
import redisLogo from '../assets/redis.png'

const CONNECTION_TYPES = [
  { id: 'postgres', logo: postgresLogo, label: 'PostgreSQL', description: 'PostgreSQL database' },
  { id: 'redshift', logo: redshiftLogo, label: 'Amazon Redshift', description: 'Amazon Redshift data warehouse' },
  { id: 'mysql', logo: mysqlLogo, label: 'MySQL', description: 'MySQL database' },
  { id: 'd1', logo: d1Logo, label: 'Cloudflare D1', description: 'Cloudflare SQLite database over HTTPS' },
  { id: 'sqlite', logo: sqliteLogo, label: 'SQLite', description: 'Local SQLite database file' },
  { id: 'redis', logo: redisLogo, label: 'Redis', description: 'Redis key-value store' }
]

const CONNECTION_COLORS = [
  { label: 'Blue', value: '#2563eb' },
  { label: 'Cyan', value: '#0891b2' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Emerald', value: '#059669' },
  { label: 'Lime', value: '#65a30d' },
  { label: 'Amber', value: '#ca8a04' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Rose', value: '#e11d48' },
  { label: 'Pink', value: '#db2777' },
  { label: 'Fuchsia', value: '#c026d3' },
  { label: 'Purple', value: '#9333ea' },
  { label: 'Violet', value: '#7c3aed' },
  { label: 'Indigo', value: '#4f46e5' },
  { label: 'Sky', value: '#0284c7' },
  { label: 'Slate', value: '#475569' },
  { label: 'Gray', value: '#64748b' },
  { label: 'Stone', value: '#78716c' },
  { label: 'Ochre', value: '#a16207' },
  { label: 'Crimson', value: '#be123c' }
]

const CONNECTION_COLOR_VALUES = new Set(CONNECTION_COLORS.map(color => color.value))

const FIELD_SCHEMAS = {
  postgres: [
    { key: 'host', label: 'Host', placeholder: 'localhost', type: 'text' },
    { key: 'port', label: 'Port', placeholder: '5432', type: 'text' },
    { key: 'database', label: 'Database', placeholder: 'my_database', type: 'text' },
    { key: 'user', label: 'User', placeholder: 'postgres', type: 'text' },
    { key: 'password', label: 'Password', placeholder: '••••••••', type: 'password' }
  ],
  redshift: [
    { key: 'host', label: 'Host', placeholder: 'cluster.region.redshift.amazonaws.com', type: 'text' },
    { key: 'port', label: 'Port', placeholder: '5439', type: 'text' },
    { key: 'database', label: 'Database', placeholder: 'dev', type: 'text' },
    { key: 'user', label: 'User', placeholder: 'admin', type: 'text' },
    { key: 'password', label: 'Password', placeholder: '••••••••', type: 'password' }
  ],
  mysql: [
    { key: 'host', label: 'Host', placeholder: 'localhost', type: 'text' },
    { key: 'port', label: 'Port', placeholder: '3306', type: 'text' },
    { key: 'database', label: 'Database', placeholder: 'my_database', type: 'text' },
    { key: 'user', label: 'User', placeholder: 'root', type: 'text' },
    { key: 'password', label: 'Password', placeholder: '••••••••', type: 'password' }
  ],
  d1: [
    { key: 'accountId', label: 'Account ID', placeholder: '32-character account ID', type: 'text' },
    { key: 'databaseId', label: 'Database ID', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', type: 'text' },
    { key: 'password', label: 'API token', placeholder: 'Cloudflare API token', type: 'password' }
  ],
  sqlite: [
    { key: 'filePath', label: 'Database File', placeholder: '/path/to/database.db', type: 'text' }
  ],
  redis: [
    { key: 'host', label: 'Host', placeholder: 'localhost', type: 'text' },
    { key: 'port', label: 'Port', placeholder: '6379', type: 'text' },
    { key: 'database', label: 'Database', placeholder: '0', type: 'text' },
    { key: 'user', label: 'Username', placeholder: '(optional)', type: 'text' },
    { key: 'password', label: 'Password', placeholder: '(optional)', type: 'password' }
  ]
}

const EMPTY_CREDS_BY_TYPE = {
  postgres: { host: 'localhost', port: '5432', database: '', user: '', password: '', ssl: true, sslVerify: true },
  redshift: { host: '', port: '5439', database: '', user: '', password: '', ssl: true, sslVerify: true },
  mysql: { host: 'localhost', port: '3306', database: '', user: '', password: '', ssl: false, sslVerify: true },
  d1: { accountId: '', databaseId: '', password: '' },
  sqlite: { filePath: '' },
  redis: { host: 'localhost', port: '6379', database: '0', user: '', password: '', ssl: false, sslVerify: true }
}

function getEmptyCredsForType(type) {
  return EMPTY_CREDS_BY_TYPE[type] || EMPTY_CREDS_BY_TYPE.postgres
}

const INVISIBLE_RE = /[\u00A0\u200B\uFEFF]/gu

function trimCredsWhitespace(rawCreds, fieldSchemas) {
  const trimmed = { ...rawCreds }
  const affected = []
  for (const f of fieldSchemas) {
    const val = rawCreds[f.key]
    if (typeof val !== 'string') continue
    const clean = val.replace(INVISIBLE_RE, ' ').trim()
    if (clean !== val) {
      trimmed[f.key] = clean
      affected.push(f.label)
    }
  }
  return { trimmed, affected }
}

function parseConnectionString(str) {
  try {
    const url = new URL(str)
    const protocol = url.protocol.replace(/:$/, '').toLowerCase()
    if (!['postgres', 'postgresql', 'redshift', 'mysql', 'redis', 'rediss'].includes(protocol)) return null
    const dbType = protocol === 'mysql'
      ? 'mysql'
      : protocol === 'redis' || protocol === 'rediss'
        ? 'redis'
        : protocol === 'redshift' ? 'redshift' : 'postgres'
    const defaultPort = dbType === 'redis' ? '6379' : dbType === 'mysql' ? '3306' : dbType === 'redshift' ? '5439' : '5432'
    const { user, password } = connectionUrlFields(str)
    return {
      host: url.hostname || 'localhost',
      port: url.port || defaultPort,
      database: url.pathname.replace(/^\//, '') || '',
      user,
      password,
      ...connectionTls(url, dbType),
      dbType,
      connectionString: str
    }
  } catch {
    return null
  }
}

function connectionStringProtocolForType(type) {
  if (type === 'redis') return 'redis'
  if (type === 'mysql') return 'mysql'
  if (type === 'redshift') return 'redshift'
  return 'postgresql'
}

function defaultPortForType(type) {
  if (type === 'redis') return '6379'
  if (type === 'mysql') return '3306'
  if (type === 'redshift') return '5439'
  return '5432'
}

function connectionStringHelp(type) {
  if (type === 'redis') return 'redis://username:password@host:6379/0'
  if (type === 'mysql') return 'mysql://user:pass@host:3306/db'
  if (type === 'redshift') return 'redshift://user:pass@cluster.region.redshift.amazonaws.com:5439/dev'
  return 'postgresql://user:pass@host:5432/db'
}

function filenameFromPath(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  return normalized.split('/').filter(Boolean).pop() || ''
}

function getConnectionStringCredentials(raw, type) {
  const effectiveCreds = parseConnectionString(raw)
  if (!effectiveCreds) {
    return { ok: false, error: `Invalid connection string - use ${connectionStringHelp(type)}` }
  }
  if (effectiveCreds.dbType !== type) {
    const expected = type === 'redis' ? 'redis:// or rediss://' : `${connectionStringProtocolForType(type)}://`
    return { ok: false, error: `This ${CONNECTION_TYPES.find(t => t.id === type)?.label || 'database'} connection expects ${expected}` }
  }
  if (type === 'redshift') return { ok: true, credentials: { ...effectiveCreds, ssl: true } }
  return { ok: true, credentials: effectiveCreds }
}

function ThemeIcon({ themePref }) {
  if (themePref === 'dark') return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M11.5 9A5.5 5.5 0 0 1 5 2.5a5.5 5.5 0 1 0 6.5 6.5z"/>
    </svg>
  )
  if (themePref === 'system') return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="2" width="12" height="8" rx="1.5"/>
      <path d="M5 12h4M7 10v2"/>
    </svg>
  )
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="7" cy="7" r="2.5"/>
      <path d="M7 1.5V3M7 11v1.5M1.5 7H3M11 7h1.5M3.4 3.4l1.1 1.1M9.5 9.5l1.1 1.1M10.6 3.4l-1.1 1.1M4.5 9.5l-1.1 1.1"/>
    </svg>
  )
}

function DbIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
      <ellipse cx="7" cy="4" rx="5" ry="2.2"/>
      <path d="M2 4v6c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V4"/>
      <path d="M2 7c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2"/>
    </svg>
  )
}

function GroupDbIcon() {
  return (
    <svg width="15" height="13" viewBox="0 0 16 14" fill="none" stroke="currentColor" strokeWidth="1.5">
      <ellipse cx="9" cy="4" rx="4.5" ry="2"/>
      <path d="M4.5 4v6c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V4"/>
      <path d="M4.5 7c0 1.1 2 2 4.5 2s4.5-.9 4.5-2"/>
      <ellipse cx="4.5" cy="5.5" rx="3" ry="1.4" fill="var(--color-background-secondary)"/>
      <ellipse cx="4.5" cy="5.5" rx="3" ry="1.4"/>
    </svg>
  )
}

function SchemaPlanIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1.5" y="1.5" width="4.2" height="3.4" rx="0.8"/>
      <rect x="8.3" y="1.5" width="4.2" height="3.4" rx="0.8"/>
      <rect x="4.9" y="9.1" width="4.2" height="3.4" rx="0.8"/>
      <path d="M5.7 3.2h2.6M3.6 4.9v2.2c0 .7.6 1.3 1.3 1.3H7v.7M10.4 4.9v2.2c0 .7-.6 1.3-1.3 1.3H7v.7"/>
    </svg>
  )
}

function PinIcon({ filled = false }) {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.4 1.6 12.4 5.6"/>
      <path d="m9.7 4.3-3 3 1.8 3.6-.6.6-2.9-2.9-2.6 2.6-.8-.8L4.2 7.8 1.3 4.9l.6-.6 3.6 1.8 3-3"/>
    </svg>
  )
}

function normalizeConnectionColor(color) {
  if (!color) return ''
  const value = String(color).trim().toLowerCase()
  return CONNECTION_COLOR_VALUES.has(value) ? value : ''
}

function connectionColorLabel(color) {
  const normalized = normalizeConnectionColor(color)
  return CONNECTION_COLORS.find(option => option.value === normalized)?.label || 'Assigned Color'
}

function getConnectionIconStyle(conn, active = false) {
  const color = normalizeConnectionColor(conn?.connectionColor)
  if (!color) return active ? styles.connItemIconActive : {}
  return {
    color,
    background: `${color}14`,
    borderColor: `${color}55`
  }
}

function apiKeyEntryLabel(hasKey, error) {
  if (error) return 'Error'
  return hasKey ? 'Active' : 'Add Your Key'
}

function apiKeyEntryButtonStyle(hasKey, error) {
  if (hasKey && !error) {
    return {
      color: 'var(--color-success-text)',
      background: 'var(--color-success-bg)',
      border: '1px solid var(--color-success-border)'
    }
  }
  return {
    color: 'var(--color-error-text)',
    background: 'var(--color-error-bg)',
    border: '1px solid var(--color-error-border)'
  }
}

function connectionDisplayName(conn) {
  if (!conn?.name && conn?.type === 'sqlite' && conn?.filePath) {
    return filenameFromPath(conn.filePath) || 'SQLite database'
  }
  return conn?.name || conn?.database || 'Database connection'
}

function connectionMeta(conn) {
  if (conn?.type === 'group') return `${(conn.connections || []).length} databases`
  return ''
}

const DATABASE_TYPES = new Map(CONNECTION_TYPES.map(type => [type.id, type]))
const MAX_CARD_LOGOS = 3

function ConnectionLogos({ types }) {
  if (!types.length) return <span style={styles.connCardIcon}><GroupDbIcon /></span>

  return (
    <span className="conn-logos" role="img" aria-label={types.map(type => type.label).join(', ')}>
      {types.slice(0, MAX_CARD_LOGOS).map(type => (
        <span className="conn-logo" key={type.id}>
          <img src={type.logo} alt="" draggable={false} />
        </span>
      ))}
      {types.length > MAX_CARD_LOGOS && (
        <span className="conn-logo-count">+{types.length - MAX_CARD_LOGOS}</span>
      )}
    </span>
  )
}

function isPinned(conn) {
  return Number.isFinite(Number(conn?.pinnedAt))
}

function ConnCard({ conn, typesByConnection, disabled, connecting, onConnect, onEdit, onDelete, onTogglePin }) {
  const isGroup = conn.type === 'group'
  const types = isGroup
    ? [...new Set((conn.connections || []).map(id => typesByConnection.get(id)).filter(Boolean))]
    : [typesByConnection.get(conn.id)]
  const pinned = isPinned(conn)
  const color = normalizeConnectionColor(conn.connectionColor)
  const connectDisabled = disabled

  return (
    <div
      className={`conn-card${color ? ' has-connection-color' : ''}`}
      style={{
        ...styles.connCard,
        ...(color ? { '--conn-card-accent': color } : {})
      }}
    >
      <div style={styles.connCardTop}>
        <ConnectionLogos types={types} />
        <div style={styles.connCardTopControls}>
          {(!pinned || !isGroup) && (
            <span className="conn-type-badge" style={styles.connCardBadge}>{isGroup ? 'Group' : types[0].label}</span>
          )}
          <button
            type="button"
            className="conn-card-hover-action"
            style={styles.connCardDeleteBtn}
            onClick={onDelete}
            title="Remove"
            aria-label={`Remove ${connectionDisplayName(conn)}`}
          >
            x
          </button>
          <button
            type="button"
            className={`conn-card-hover-action${pinned ? ' is-pinned' : ''}`}
            style={{
              ...styles.connCardPinBtn,
              ...(pinned ? styles.connCardPinBtnActive : {})
            }}
            onClick={onTogglePin}
            title={pinned ? 'Unpin' : 'Pin'}
            aria-label={`${pinned ? 'Unpin' : 'Pin'} ${connectionDisplayName(conn)}`}
          >
            <PinIcon filled={pinned} />
          </button>
        </div>
      </div>
      <div style={styles.connCardName}>{connectionDisplayName(conn)}</div>
      {connectionMeta(conn) && <div style={styles.connCardMeta}>{connectionMeta(conn)}</div>}
      <div style={styles.connCardActions}>
        <button
          type="button"
          className={connecting ? 'conn-card-connect is-connecting' : 'conn-card-connect'}
          style={{ ...styles.cardConnectBtn, ...(connectDisabled ? styles.disabledInline : {}) }}
          onClick={onConnect}
          disabled={connectDisabled}
        >
          Connect
        </button>
        <button type="button" style={styles.cardEditBtn} onClick={onEdit}>
          Edit
        </button>
      </div>
    </div>
  )
}

function SchemaPlanCard({ plan, onOpen, onDelete }) {
  return (
    <div className="conn-card" style={styles.connCard}>
      <div style={styles.connCardTop}>
        <span style={{ ...styles.connCardIcon, color: '#0d9488', background: 'rgba(13,148,136,0.1)', borderColor: 'rgba(13,148,136,0.35)' }}>
          <SchemaPlanIcon />
        </span>
        <div style={styles.connCardTopControls}>
          <button
            type="button"
            className="conn-card-hover-action"
            style={styles.connCardDeleteBtn}
            onClick={onDelete}
            title="Remove"
            aria-label={`Remove ${plan.name}`}
          >
            x
          </button>
          <span style={styles.connCardBadge}>Schema Plan</span>
        </div>
      </div>
      <div style={styles.connCardName}>{plan.name || 'Untitled schema plan'}</div>
      <div style={styles.connCardMeta}>
        {(plan.tableCount || 0)} tables · {(plan.relationshipCount || 0)} relationships
      </div>
      <div style={styles.connCardActions}>
        <button type="button" style={styles.cardConnectBtn} onClick={onOpen}>
          Open
        </button>
      </div>
    </div>
  )
}

export default function ConnectionScreen({ hasApiKey, onApiKeyChange, onConnected, onOpenSchemaPlan, themePref, onToggleTheme, onError, onPreviewNotice }) {
  const [mode, setMode] = useState('fields')
  const [creds, setCreds] = useState(getEmptyCredsForType('postgres'))
  const [connString, setConnString] = useState('')
  const [connName, setConnName] = useState('')
  const [connectionColor, setConnectionColor] = useState('')
  const [colorPickerOpen, setColorPickerOpen] = useState(false)
  const colorPickerRef = useRef(null)
  const [profileExtras, setProfileExtras] = useState(null)
  const [profileDownloadOpen, setProfileDownloadOpen] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  const [status, setStatus] = useState(null)
  const [connectingConnectionId, setConnectingConnectionId] = useState(null)
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false)
  const [modalApiKey, setModalApiKey] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [apiKeySaving, setApiKeySaving] = useState(false)
  const [apiKeyError, setApiKeyError] = useState(null)
  const [confirmRemoveApiKey, setConfirmRemoveApiKey] = useState(false)
  const [showConnectionString, setShowConnectionString] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [savedConnections, setSavedConnections] = useState([])
  const [schemaPlans, setSchemaPlans] = useState([])
  const [schemaPlanName, setSchemaPlanName] = useState('')
  const [creatingSchemaPlan, setCreatingSchemaPlan] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [loadedConnName, setLoadedConnName] = useState('')
  const [centerMode, setCenterMode] = useState('grid')
  const [newConnDbStep, setNewConnDbStep] = useState('picker')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState('az')
  const [connectionFilter, setConnectionFilter] = useState('all')
  const [selectedType, setSelectedType] = useState('')
  const [groupName, setGroupName] = useState('')
  const [groupNameEdited, setGroupNameEdited] = useState(false)
  const [selectedGroupIds, setSelectedGroupIds] = useState(new Set())
  const [editingGroupId, setEditingGroupId] = useState(null)
  const [formBaseline, setFormBaseline] = useState(null)
  const [groupBaseline, setGroupBaseline] = useState(null)
  const [pendingNavigation, setPendingNavigation] = useState(null)
  const [pendingDeleteConnection, setPendingDeleteConnection] = useState(null)
  const [pendingDeleteSchemaPlan, setPendingDeleteSchemaPlan] = useState(null)
  const [deletingConnection, setDeletingConnection] = useState(false)
  const [deletingSchemaPlan, setDeletingSchemaPlan] = useState(false)
  const [trimNotice, setTrimNotice] = useState(null)

  useEffect(() => {
    window.api.connectionsList().then(setSavedConnections)
    window.api.schemaPlansList?.().then(list => setSchemaPlans(Array.isArray(list) ? list : [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!colorPickerOpen) return undefined

    function closePicker(e) {
      if (colorPickerRef.current && colorPickerRef.current.contains(e.target)) return
      setColorPickerOpen(false)
    }

    function handleKeydown(e) {
      if (e.key === 'Escape') setColorPickerOpen(false)
    }

    document.addEventListener('mousedown', closePicker)
    document.addEventListener('keydown', handleKeydown)
    return () => {
      document.removeEventListener('mousedown', closePicker)
      document.removeEventListener('keydown', handleKeydown)
    }
  }, [colorPickerOpen])

  useEffect(() => {
    if (!status || typeof status !== 'object' || !status.success) return undefined
    const timeout = setTimeout(() => setStatus(null), 3500)
    return () => clearTimeout(timeout)
  }, [status])

  function updateCred(key, val) {
    setCreds(c => ({ ...c, [key]: val }))
  }

  function connectionFormSnapshot(next = {}) {
    return JSON.stringify({
      mode: next.mode ?? mode,
      connName: next.connName ?? connName,
      connectionColor: normalizeConnectionColor(next.connectionColor ?? connectionColor),
      connString: next.connString ?? connString,
      creds: next.creds ?? creds
    })
  }

  function groupFormSnapshot(next = {}) {
    return JSON.stringify({
      groupName: next.groupName ?? groupName,
      connectionColor: normalizeConnectionColor(next.connectionColor ?? connectionColor),
      selectedGroupIds: [...(next.selectedGroupIds ?? selectedGroupIds)].sort()
    })
  }

  function buildSavedConnectionCredentials(conn) {
    if (conn?.type === 'd1') return { accountId: conn.accountId, databaseId: conn.databaseId, password: conn.password, dbType: 'd1', connectionId: conn.id }
    if (conn?.type === 'sqlite') {
      return {
        filePath: conn.filePath,
        dbType: 'sqlite',
        connectionId: conn.id
      }
    }

    const credentials = {
      host: conn.host,
      port: conn.port,
      database: conn.database,
      user: conn.user,
      password: conn.password,
      ssl: conn.ssl,
      sslVerify: conn.sslVerify,
      dbType: conn.type || 'postgres',
      connectionId: conn.id
    }

    if (conn.connectionStringMode && conn.connectionString) {
      try {
        const url = new URL(conn.connectionString)
        url.hostname = conn.host || url.hostname || 'localhost'
        url.port = String(conn.port || url.port || defaultPortForType(conn.type))
        url.pathname = `/${conn.database || url.pathname.replace(/^\//, '') || ''}`
        url.username = conn.user || ''
        url.password = conn.password || ''
        return { ...credentials, connectionString: url.toString() }
      } catch {
        return credentials
      }
    }

    return credentials
  }

  async function handleImportProfile() {
    setProfileBusy(true)
    try {
      const result = await window.api.connectionsImportProfile()
      if (result.canceled) return
      if (!result.ok) {
        onError?.({ timestamp: Date.now(), code: 'CONNECTION_PROFILE_ERROR', message: result.error })
        return
      }
      loadSavedConn({ ...result.connection, id: null })
      setSelectedType(result.connection.type)
      setCenterMode('new-connection')
      setTrimNotice(null)
      setStatus({ message: `Profile imported${result.connection.profileExtras?.rules !== undefined ? ' with Data Rules' : ''}${result.connection.profileExtras?.commands ? ` and ${result.connection.profileExtras.commands.length} Commands` : ''}. Review the details, then save to restore them.` })
    } catch {
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_PROFILE_ERROR', message: 'Could not import the connection profile.' })
    } finally {
      setProfileBusy(false)
    }
  }

  async function handleExportProfile({ includeRules, includeCommands }) {
    setProfileBusy(true)
    try {
      const result = await window.api.connectionsExportProfile(editingId, { includeRules, includeCommands })
      if (result.ok) setStatus({ message: 'Connection profile downloaded.' })
      return result
    } catch {
      return { ok: false, error: 'Could not download the connection profile.' }
    } finally {
      setProfileBusy(false)
    }
  }

  function loadSavedConn(conn) {
    const { id, name, type, profileExtras: extras, connectionColor: savedColor, ...rest } = conn
    setProfileExtras(extras || null)
    setProfileDownloadOpen(false)
    const nextCreds = { ...getEmptyCredsForType(type), ...rest }
    // A missing flag on older saved connections meant verification was off.
    if ('sslVerify' in nextCreds) nextCreds.sslVerify = rest.sslVerify === true
    let nextMode = 'fields'
    let nextConnString = ''
    setShowPassword(false)
    setCenterMode('edit-connection')
    setNewConnDbStep('form')
    setCreds(nextCreds)
    setConnName(name || '')
    setConnectionColor(normalizeConnectionColor(savedColor))
    setLoadedConnName(name || '')
    setEditingId(id)
    setEditingGroupId(null)
    setColorPickerOpen(false)
    setStatus(null)
    if (type === 'sqlite' || type === 'd1') {
      nextMode = 'fields'
      nextConnString = ''
    } else if (rest.connectionStringMode) {
      nextMode = 'string'
      try {
        const defaultPort = defaultPortForType(type)
        const protocol = connectionStringProtocolForType(type)
        const base = rest.connectionString || `${protocol}://${rest.host || 'localhost'}:${rest.port || defaultPort}/${rest.database || ''}`
        const url = new URL(base)
        url.hostname = rest.host || url.hostname || 'localhost'
        url.port = String(rest.port || url.port || defaultPort)
        url.pathname = `/${rest.database || url.pathname.replace(/^\//, '') || ''}`
        url.username = rest.user || ''
        url.password = rest.password || ''
        nextConnString = url.toString()
      } catch {
        nextConnString = rest.connectionString || ''
      }
    } else if (rest.connectionString) {
      nextMode = 'string'
      nextConnString = rest.connectionString
    } else {
      nextMode = 'fields'
      nextConnString = ''
    }
    setMode(nextMode)
    setShowConnectionString(false)
    setConnString(nextConnString)
    setFormBaseline(connectionFormSnapshot({
      mode: nextMode,
      connName: name || '',
      connectionColor: savedColor,
      connString: nextConnString,
      creds: nextCreds
    }))
    setGroupBaseline(null)
  }

  function loadSavedGroup(group) {
    const nextSelectedIds = new Set(group.connections || [])
    setShowPassword(false)
    setCenterMode('edit-group')
    setEditingGroupId(group.id)
    setGroupName(group.name || '')
    setGroupNameEdited(true)
    setSelectedGroupIds(nextSelectedIds)
    setEditingId(null); setProfileExtras(null)
    setConnectionColor(normalizeConnectionColor(group.connectionColor))
    setColorPickerOpen(false)
    setStatus(null)
    setGroupBaseline(groupFormSnapshot({
      groupName: group.name || '',
      connectionColor: group.connectionColor || '',
      selectedGroupIds: nextSelectedIds
    }))
    setFormBaseline(null)
  }

  function clearForm() {
    setCreds(getEmptyCredsForType('postgres'))
    setConnName('')
    setConnectionColor('')
    setColorPickerOpen(false)
    setLoadedConnName('')
    setEditingId(null); setProfileExtras(null)
    setStatus(null)
    setMode('fields')
    setShowConnectionString(false)
    setShowPassword(false)
    setConnString('')
    setNewConnDbStep('picker')
    setSelectedType('')
    setCenterMode('grid')
    setGroupName('')
    setSchemaPlanName('')
    setGroupNameEdited(false)
    setSelectedGroupIds(new Set())
    setEditingGroupId(null)
    setTrimNotice(null)
    setFormBaseline(null)
    setGroupBaseline(null)
  }

  function resetFormStateForGrid({ preserveStatus = false } = {}) {
    setCreds(getEmptyCredsForType('postgres'))
    setConnName('')
    setConnectionColor('')
    setColorPickerOpen(false)
    setLoadedConnName('')
    setEditingId(null); setProfileExtras(null)
    setMode('fields')
    setShowConnectionString(false)
    setShowPassword(false)
    setConnString('')
    setNewConnDbStep('picker')
    setSelectedType('')
    setCenterMode('grid')
    setGroupName('')
    setSchemaPlanName('')
    setGroupNameEdited(false)
    setSelectedGroupIds(new Set())
    setEditingGroupId(null)
    setTrimNotice(null)
    if (!preserveStatus) setStatus(null)
    setFormBaseline(null)
    setGroupBaseline(null)
  }

  function hasUnsavedChanges() {
    if (centerMode === 'edit-connection' && formBaseline) return formBaseline !== connectionFormSnapshot()
    if (centerMode === 'edit-group' && groupBaseline) return groupBaseline !== groupFormSnapshot()
    return false
  }

  function navigateWithUnsavedGuard(action) {
    if (hasUnsavedChanges()) {
      setPendingNavigation({ action })
      return
    }
    action()
  }

  function closeUnsavedPrompt() {
    setPendingNavigation(null)
  }

  function discardUnsavedAndContinue() {
    const action = pendingNavigation?.action
    setPendingNavigation(null)
    action?.()
  }

  async function saveUnsavedAndContinue() {
    const action = pendingNavigation?.action
    if (centerMode === 'edit-group') {
      const saved = await handleSaveGroup({ afterSuccess: action })
      if (saved) setPendingNavigation(null)
      return
    }
    const saved = await handleSaveConnection({ afterSuccess: action })
    if (saved) setPendingNavigation(null)
  }

  function requestDeleteConn(e, conn) {
    e.stopPropagation()
    setPendingDeleteConnection(conn)
  }

  function closeDeletePrompt() {
    if (deletingConnection) return
    setPendingDeleteConnection(null)
  }

  function closeDeleteSchemaPlanPrompt() {
    if (deletingSchemaPlan) return
    setPendingDeleteSchemaPlan(null)
  }

  async function confirmDeleteConn() {
    const conn = pendingDeleteConnection
    if (!conn || deletingConnection) return
    setDeletingConnection(true)
    try {
      const result = await window.api.connectionsDelete(conn.id)
      if (result?.ok === false) {
        setStatus({ error: result.error || 'Could not delete connection' })
        return
      }
      const nextConnections = await window.api.connectionsList()
      setSavedConnections(nextConnections)
      if (editingId === conn.id) clearForm()
      if (editingGroupId === conn.id || (editingGroupId && !nextConnections.some(c => c.id === editingGroupId))) clearForm()
      setPendingDeleteConnection(null)
    } catch (err) {
      const message = err.message || 'Could not delete connection'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    } finally {
      setDeletingConnection(false)
    }
  }

  async function handleCreateSchemaPlan() {
    const name = schemaPlanName.trim()
    if (!name) {
      setStatus({ error: 'Schema plan name is required' })
      return
    }
    setCreatingSchemaPlan(true)
    setStatus('saving')
    try {
      const result = await window.api.schemaPlanCreate(name)
      if (!result?.ok || !result.plan) {
        setStatus({ error: result?.error || 'Could not create schema plan.' })
        return
      }
      setSchemaPlans(prev => [result.plan, ...prev])
      setSchemaPlanName('')
      setStatus(null)
      onOpenSchemaPlan?.(result.plan)
    } catch (err) {
      const message = err.message || 'Could not create schema plan.'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'SCHEMA_PLAN_ERROR', message })
    } finally {
      setCreatingSchemaPlan(false)
    }
  }

  async function confirmDeleteSchemaPlan() {
    const plan = pendingDeleteSchemaPlan
    if (!plan || deletingSchemaPlan) return
    setDeletingSchemaPlan(true)
    try {
      const result = await window.api.schemaPlanDelete(plan.id)
      if (result?.ok === false) {
        setStatus({ error: result.error || 'Could not delete schema plan' })
        return
      }
      setSchemaPlans(prev => prev.filter(item => item.id !== plan.id))
      setPendingDeleteSchemaPlan(null)
    } catch (err) {
      const message = err.message || 'Could not delete schema plan'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'SCHEMA_PLAN_ERROR', message })
    } finally {
      setDeletingSchemaPlan(false)
    }
  }

  async function handleSaveName() {
    if (!editingId) return
    const name = connName.trim()
    if (!name) {
      setStatus({ error: 'Connection name is required' })
      return
    }

    setStatus('savingName')
    const result = await window.api.connectionsUpdateMetadata(editingId, { name })
    if (!result?.ok) {
      setStatus({ error: result?.error || 'Could not save connection name' })
      return
    }

    setSavedConnections(prev => prev.map(conn => (
      conn.id === editingId ? result.connection : conn
    )))
    setLoadedConnName(result.connection.name || '')
    setConnName(result.connection.name || '')
    setFormBaseline(connectionFormSnapshot({ connName: result.connection.name || '' }))
    setStatus({ success: true, message: 'Connection name saved' })
  }

  async function handleSelectConnectionColor(color) {
    const nextColor = normalizeConnectionColor(color)
    setConnectionColor(nextColor)
    setColorPickerOpen(false)

    if (!editingId && !editingGroupId) return

    const result = await window.api.connectionsUpdateMetadata(editingId || editingGroupId, { connectionColor: nextColor })
    if (!result?.ok) {
      setStatus({ error: result?.error || 'Could not save connection color' })
      return
    }

    const targetId = editingId || editingGroupId
    setSavedConnections(prev => prev.map(conn => (
      conn.id === targetId ? result.connection : conn
    )))
    if (editingGroupId) {
      setGroupBaseline(groupFormSnapshot({ connectionColor: nextColor }))
    } else {
      setFormBaseline(connectionFormSnapshot({ connectionColor: nextColor }))
    }
    setStatus({ success: true, message: nextColor ? 'Connection color saved' : 'Connection color reset' })
  }

  async function handleTogglePin(e, conn) {
    e.stopPropagation()
    const nextPinnedAt = isPinned(conn) ? null : Date.now()
    try {
      const result = await window.api.connectionsUpdateMetadata(conn.id, { pinnedAt: nextPinnedAt })
      if (!result?.ok) {
        setStatus({ error: result?.error || 'Could not update pinned connection' })
        return
      }
      setSavedConnections(prev => prev.map(item => (
        item.id === conn.id ? result.connection : item
      )))
    } catch (err) {
      const message = err.message || 'Could not update pinned connection'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    }
  }

  function closeApiKeyModal() {
    setModalApiKey('')
    setShowApiKey(false)
    setApiKeyModalOpen(false)
  }

  async function openApiKeyModal() {
    try {
      setModalApiKey(hasApiKey ? await window.api.getApiKey() : '')
    } catch {
      setApiKeyError('Could not read the saved key. Please enter it again.')
      setModalApiKey('')
    }
    setConfirmRemoveApiKey(false)
    setShowApiKey(false)
    setApiKeyModalOpen(true)
  }

  async function handleSaveApiKey() {
    if (!modalApiKey.trim() || apiKeySaving) return
    setApiKeySaving(true)
    setApiKeyError(null)
    try {
      const result = await window.api.saveValidatedApiKey(modalApiKey.trim())
      if (!result?.ok) {
        setApiKeyError(result?.error || 'Could not validate Anthropic API key.')
        return
      }
      onApiKeyChange(true)
      setConfirmRemoveApiKey(false)
      closeApiKeyModal()
    } catch (err) {
      setApiKeyError(err.message || 'Could not validate Anthropic API key.')
    } finally {
      setApiKeySaving(false)
    }
  }

  async function handleClearApiKey() {
    if (!confirmRemoveApiKey) {
      setConfirmRemoveApiKey(true)
      return
    }
    try {
      await window.api.clearApiKey()
      setModalApiKey('')
      setApiKeyError(null)
      setConfirmRemoveApiKey(false)
      onApiKeyChange(false)
    } catch (err) {
      setApiKeyError(err.message || 'Could not remove Anthropic API key.')
    }
  }

  async function handleConnect() {
    if (!hasApiKey) {
      setStatus({ error: 'Anthropic API key is required' })
      return
    }
    let effectiveCreds
    if (!['sqlite', 'd1'].includes(activeType) && mode === 'string') {
      const raw = connString
      const cleaned = raw.replace(INVISIBLE_RE, ' ').trim()
      if (cleaned !== raw) {
        setConnString(cleaned)
        setTrimNotice('Whitespace was removed from the connection string')
      } else {
        setTrimNotice(null)
      }
      const parsed = getConnectionStringCredentials(cleaned, activeType)
      if (!parsed.ok) {
        setStatus({ error: parsed.error })
        return
      }
      effectiveCreds = parsed.credentials
    } else {
      const { trimmed, affected } = trimCredsWhitespace(creds, fields)
      if (affected.length > 0) {
        setCreds(trimmed)
        setTrimNotice(`Whitespace removed from: ${affected.join(', ')}`)
      } else {
        setTrimNotice(null)
      }
      effectiveCreds = trimmed
    }
    setStatus('connecting')
    try {
      const type = editingId
        ? (savedConnections.find(c => c.id === editingId)?.type || 'postgres')
        : selectedType
      const result = await window.api.dbConnect({ ...effectiveCreds, dbType: type, ...(editingId ? { connectionId: editingId } : {}) })
      if (!result.ok) {
        setStatus({ error: result.error })
        return
      }
      const name = connName.trim() || (type === 'sqlite' ? filenameFromPath(effectiveCreds.filePath) : type === 'd1' ? 'Cloudflare D1' : effectiveCreds.database) || 'Database connection'
      const saved = await window.api.connectionsSave({ ...(editingId ? { id: editingId } : {}), name, type, connectionColor, ...effectiveCreds, ...(!editingId && profileExtras ? { profileExtras } : {}) })
      if (!saved?.id) throw new Error(saved?.error || 'Could not save connection profile.')
      setSavedConnections(prev => {
        const idx = prev.findIndex(c => c.id === saved.id)
        if (idx >= 0) { const next = [...prev]; next[idx] = saved; return next }
        return [saved, ...prev]
      })
      setEditingId(saved.id)
      setProfileExtras(null)
      const scopeResult = await window.api.activeScopeSet(`connection:${saved.id}`)
      if (!scopeResult?.ok) {
        setStatus({ error: scopeResult?.error || 'Could not activate connection scope' })
        return
      }
      onConnected({ connectionId: saved.id, credentials: { ...effectiveCreds, dbType: type }, schema: result.schema, schemaTree: result.schemaTree || [] })
    } catch (err) {
      const message = err.message || 'Could not connect to the database.'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    }
  }

  async function handleSaveConnection(options = {}) {
    const { afterSuccess } = options
    let effectiveCreds
    if (!['sqlite', 'd1'].includes(activeType) && mode === 'string') {
      const raw = connString
      const cleaned = raw.replace(INVISIBLE_RE, ' ').trim()
      if (cleaned !== raw) {
        setConnString(cleaned)
        setTrimNotice('Whitespace was removed from the connection string')
      } else {
        setTrimNotice(null)
      }
      const parsed = getConnectionStringCredentials(cleaned, activeType)
      if (!parsed.ok) {
        setStatus({ error: parsed.error })
        return false
      }
      effectiveCreds = parsed.credentials
    } else {
      const { trimmed, affected } = trimCredsWhitespace(creds, fields)
      if (affected.length > 0) {
        setCreds(trimmed)
        setTrimNotice(`Whitespace removed from: ${affected.join(', ')}`)
      } else {
        setTrimNotice(null)
      }
      effectiveCreds = trimmed
    }

    setStatus('saving')
    try {
      const type = editingId
        ? (savedConnections.find(c => c.id === editingId)?.type || 'postgres')
        : selectedType
      const testResult = await window.api.dbTest({ ...effectiveCreds, dbType: type })
      if (!testResult.ok) {
        setStatus({ error: testResult.error })
        return false
      }

      const name = connName.trim() || (type === 'sqlite' ? filenameFromPath(effectiveCreds.filePath) : type === 'd1' ? 'Cloudflare D1' : effectiveCreds.database) || 'Database connection'
      const saved = await window.api.connectionsSave({ ...(editingId ? { id: editingId } : {}), name, type, connectionColor, ...effectiveCreds, ...(!editingId && profileExtras ? { profileExtras } : {}) })
      if (!saved?.id) throw new Error(saved?.error || 'Could not save connection profile.')
      setSavedConnections(prev => {
        const idx = prev.findIndex(c => c.id === saved.id)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = saved
          return next
        }
        return [saved, ...prev]
      })
      setFormBaseline(connectionFormSnapshot({
        mode,
        connName: saved.name || '',
        connectionColor: saved.connectionColor || '',
        connString,
        creds: { ...getEmptyCredsForType(type), ...saved }
      }))
      if (afterSuccess) {
        afterSuccess()
      } else {
        resetFormStateForGrid({ preserveStatus: true })
      }
      setStatus({ success: true, message: 'Connection saved' })
      return true
    } catch (err) {
      const message = err.message || 'Could not save the database connection.'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
      return false
    }
  }

  async function handleTest() {
    let effectiveCreds
    if (!['sqlite', 'd1'].includes(activeType) && mode === 'string') {
      const raw = connString
      const cleaned = raw.replace(INVISIBLE_RE, ' ').trim()
      if (cleaned !== raw) {
        setConnString(cleaned)
        setTrimNotice('Whitespace was removed from the connection string')
      } else {
        setTrimNotice(null)
      }
      const parsed = getConnectionStringCredentials(cleaned, activeType)
      if (!parsed.ok) {
        setStatus({ error: parsed.error })
        return
      }
      effectiveCreds = parsed.credentials
    } else {
      const { trimmed, affected } = trimCredsWhitespace(creds, fields)
      if (affected.length > 0) {
        setCreds(trimmed)
        setTrimNotice(`Whitespace removed from: ${affected.join(', ')}`)
      } else {
        setTrimNotice(null)
      }
      effectiveCreds = trimmed
    }
    setStatus('testing')
    try {
      const result = await window.api.dbTest({ ...effectiveCreds, dbType: activeType })
      setStatus(result.ok ? { success: true } : { error: result.error })
    } catch (err) {
      const message = err.message || 'Could not test the database connection.'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    }
  }

  async function handleSaveGroup(options = {}) {
    const { afterSuccess } = options
    const name = groupName.trim()
    if (!name) {
      setStatus({ error: 'Group name is required' })
      return false
    }
    if (selectedGroupIds.size < 2) {
      setStatus({ error: 'Select at least 2 connections' })
      return false
    }
    const redisMember = [...selectedGroupIds].some(id => savedConnections.find(c => c.id === id)?.type === 'redis')
    if (redisMember) {
      setStatus({ error: 'Redis connections cannot be added to groups.' })
      return false
    }

    setStatus('saving')
    const saved = await window.api.connectionsSave({
      ...(editingGroupId ? { id: editingGroupId } : {}),
      type: 'group',
      name,
      connectionColor,
      connections: [...selectedGroupIds]
    })
    if (saved?.ok === false) {
      setStatus({ error: saved.message || saved.error || 'Could not save group.' })
      return false
    }
    setSavedConnections(prev => {
      const idx = prev.findIndex(c => c.id === saved.id)
      if (idx >= 0) {
        const next = [...prev]
        next[idx] = saved
        return next
      }
      return [saved, ...prev]
    })
    setGroupBaseline(groupFormSnapshot({
      groupName: saved.name || '',
      connectionColor: saved.connectionColor || '',
      selectedGroupIds: new Set(saved.connections || [])
    }))
    if (afterSuccess) {
      afterSuccess()
    } else {
      resetFormStateForGrid({ preserveStatus: true })
    }
    setStatus({ success: true, message: 'Group saved' })
    return true
  }

  async function handleConnectGroup() {
    if (!hasApiKey) {
      setStatus({ error: 'Anthropic API key is required' })
      return
    }
    if (!editingGroupId) {
      setStatus({ error: 'Save the group before connecting' })
      return
    }
    setStatus('connecting')
    try {
      const result = await window.api.dbConnectGroup(editingGroupId)
      if (!result.ok) {
        setStatus({ error: result.error })
        return
      }
      onConnected(result)
    } catch (err) {
      const message = err.message || 'Could not connect to the database group.'
      setStatus({ error: message })
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    }
  }

  async function handleQuickConnect(conn) {
    if (!hasApiKey) {
      setStatus({ error: 'Anthropic API key is required' })
      return
    }
    if (conn.type === 'group') {
      setConnectingConnectionId(conn.id)
      setStatus('connecting')
      try {
        const result = await window.api.dbConnectGroup(conn.id)
        if (!result.ok) {
          setStatus({ error: result.error })
          setConnectingConnectionId(null)
          return
        }
        onConnected(result)
      } catch (err) {
        const message = err.message || 'Could not connect to the database group.'
        setStatus({ error: message })
        setConnectingConnectionId(null)
        onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
      }
      return
    }

    setConnectingConnectionId(conn.id)
    setStatus('connecting')
    try {
      const credentials = buildSavedConnectionCredentials(conn)
      const result = await window.api.dbConnect(credentials)
      if (!result.ok) {
        setStatus({ error: result.error })
        setConnectingConnectionId(null)
        return
      }
      const scopeResult = await window.api.activeScopeSet(`connection:${conn.id}`)
      if (!scopeResult?.ok) {
        setStatus({ error: scopeResult?.error || 'Could not activate connection scope' })
        setConnectingConnectionId(null)
        return
      }
      onConnected({ connectionId: conn.id, credentials, schema: result.schema, schemaTree: result.schemaTree || [] })
    } catch (err) {
      const message = err.message || 'Could not connect to the database.'
      setStatus({ error: message })
      setConnectingConnectionId(null)
      onError?.({ timestamp: Date.now(), code: 'CONNECTION_ERROR', message })
    }
  }

  const busy = profileBusy || status === 'testing' || status === 'connecting' || status === 'savingName' || status === 'saving' || creatingSchemaPlan
  const nameChanged = Boolean(editingId) && connName.trim() !== loadedConnName
  const singleConns = savedConnections.filter(c => c.type !== 'group')
  const typesByConnection = new Map(singleConns.map(conn => [
    conn.id, DATABASE_TYPES.get(conn.type) || DATABASE_TYPES.get('postgres')
  ]))
  const groupConns = savedConnections.filter(c => c.type === 'group')
  const groupEligibleConns = singleConns.filter(c => c.type !== 'redis')
  const activeType = editingId
    ? (savedConnections.find(c => c.id === editingId)?.type || 'postgres')
    : (selectedType || 'postgres')
  const fields = FIELD_SCHEMAS[activeType] || FIELD_SCHEMAS.postgres
  function groupDefaultName(ids) {
    return [...ids]
      .map(id => {
        const conn = savedConnections.find(c => c.id === id && c.type !== 'group' && c.type !== 'redis')
        if (!conn) return null
        return connectionDisplayName(conn)
      })
      .filter(Boolean)
      .join(' + ')
  }

  function handleToggleGroupSelection(id) {
    const next = new Set(selectedGroupIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedGroupIds(next)
    if (!editingGroupId && !groupNameEdited) {
      setGroupName(groupDefaultName(next))
    }
  }

  const namePlaceholder = (() => {
    const c = mode === 'string' ? (parseConnectionString(connString) || {}) : creds
    if (activeType === 'sqlite' && c.filePath) return filenameFromPath(c.filePath) || 'SQLite database'
    return c.database || 'Database connection'
  })()

  const filteredSorted = savedConnections
    .filter(conn => {
      if (connectionFilter === 'schema') return false
      if (connectionFilter === 'individual' && conn.type === 'group') return false
      if (connectionFilter === 'group' && conn.type !== 'group') return false
      const q = searchQuery.trim().toLowerCase()
      if (!q) return true
      return connectionDisplayName(conn).toLowerCase().includes(q)
    })
    .sort((a, b) => {
      const aPinned = isPinned(a)
      const bPinned = isPinned(b)
      if (aPinned && bPinned) return Number(a.pinnedAt) - Number(b.pinnedAt)
      if (aPinned) return -1
      if (bPinned) return 1
      if (sortOrder === 'az') return connectionDisplayName(a).localeCompare(connectionDisplayName(b))
      if (sortOrder === 'za') return connectionDisplayName(b).localeCompare(connectionDisplayName(a))
      return 0
    })
  const filteredSchemaPlans = schemaPlans
    .filter(plan => {
      if (connectionFilter === 'individual' || connectionFilter === 'group') return false
      const q = searchQuery.trim().toLowerCase()
      if (!q) return true
      return String(plan.name || '').toLowerCase().includes(q)
    })
    .sort((a, b) => {
      if (sortOrder === 'az') return String(a.name || '').localeCompare(String(b.name || ''))
      if (sortOrder === 'za') return String(b.name || '').localeCompare(String(a.name || ''))
      return 0
    })
  const gridIsEmpty = filteredSorted.length === 0 && filteredSchemaPlans.length === 0

  return (
    <div style={styles.root}>
      <div style={styles.shell}>

        {/* Left panel */}
        <div style={styles.leftPanel}>
          <div style={styles.leftHeader}>
            <div
              style={styles.logo}
              onDoubleClick={() => window.api.resizeForRecording()}
            >
              <div style={styles.logoDot}>
                <img src={querylogikLogo} alt="" style={styles.logoImage} />
              </div>
              <span style={styles.logoText}>QueryLogik</span>
            </div>
            <button
              style={styles.themeBtn}
              onClick={onToggleTheme}
              title={themePref === 'light' ? 'Light mode' : themePref === 'dark' ? 'Dark mode' : 'System theme'}
            >
              <ThemeIcon themePref={themePref} />
            </button>
          </div>

          <p style={styles.leftSubtitle}>Connect to databases or plan a new schema.</p>

          <ConnectionDevMenu onPreviewNotice={onPreviewNotice} onError={onError} />

          <div style={styles.sidebarActions}>
            <button
              style={{ ...styles.sidebarActionBtn, ...(centerMode === 'grid' ? styles.sidebarActionBtnActive : {}) }}
              onClick={() => navigateWithUnsavedGuard(() => resetFormStateForGrid())}
            >
              <span style={styles.homeIcon}>⌂</span> Home
            </button>
            <button
              style={{ ...styles.sidebarActionBtn, ...(centerMode === 'new-connection' ? styles.sidebarActionBtnActive : {}) }}
              onClick={() => navigateWithUnsavedGuard(() => {
                setEditingId(null); setProfileExtras(null)
                setEditingGroupId(null)
                setSelectedType('')
                setNewConnDbStep('picker')
                setStatus(null)
                setTrimNotice(null)
                setFormBaseline(null)
                setGroupBaseline(null)
                setCenterMode('new-connection')
              })}
            >
              <span style={styles.newConnPlus}>+</span> New connection
            </button>
            <button
              style={styles.sidebarActionBtn}
              disabled={busy}
              onClick={() => navigateWithUnsavedGuard(handleImportProfile)}
            >
              <span style={styles.newConnPlus}>↑</span> Import profile
            </button>
            <button
              style={{
                ...styles.sidebarActionBtn,
                ...(centerMode === 'new-group' ? styles.sidebarActionBtnActive : {})
              }}
              onClick={() => navigateWithUnsavedGuard(() => {
                setEditingGroupId(null)
                setGroupName('')
                setGroupNameEdited(false)
                setSelectedGroupIds(new Set())
                setEditingId(null); setProfileExtras(null)
                setStatus(null)
                setTrimNotice(null)
                setFormBaseline(null)
                setGroupBaseline(null)
                setCenterMode('new-group')
              })}
            >
              <span style={styles.newConnPlus}>+</span> New group
            </button>
            <button
              style={{ ...styles.sidebarActionBtn, ...(centerMode === 'new-schema-plan' ? styles.sidebarActionBtnActive : {}) }}
              onClick={() => navigateWithUnsavedGuard(() => {
                setEditingId(null); setProfileExtras(null)
                setEditingGroupId(null)
                setSchemaPlanName('')
                setStatus(null)
                setTrimNotice(null)
                setFormBaseline(null)
                setGroupBaseline(null)
                setCenterMode('new-schema-plan')
              })}
            >
              <span style={styles.newConnPlus}>+</span> New schema plan
            </button>
          </div>
          <VersionLabel />
        </div>

        {/* Right panel */}
        <div style={styles.rightPanel}>
          <div style={styles.rightScroll}>

            <div style={styles.keysHeader}>
              <div style={styles.keyStatusSection}>
                <label style={styles.sectionLabel}>ANTHROPIC API KEY</label>
                <button
                  type="button"
                  style={{ ...styles.keyEntryBtn, ...apiKeyEntryButtonStyle(hasApiKey, apiKeyError) }}
                  onClick={openApiKeyModal}
                  title="Manage Anthropic API key"
                >
                  <span style={styles.keyEntryText}>{apiKeyEntryLabel(hasApiKey, apiKeyError)}</span>
                </button>
              </div>
            </div>

            <div style={styles.rightDivider} />

            {centerMode === 'grid' ? (
              <>
                <div style={styles.gridHeader}>
                  <div style={styles.filterTabs} aria-label="Connection type filter">
                    {[
                      ['all', 'All'],
                      ['individual', 'Individual'],
                      ['group', 'Groups'],
                      ['schema', 'Schema Plans']
                    ].map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        style={{
                          ...styles.filterTab,
                          ...(connectionFilter === value ? styles.filterTabActive : {})
                        }}
                        onClick={() => setConnectionFilter(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    style={{ ...styles.input, flex: 1 }}
                    type="text"
                    placeholder="Search connections and schema plans..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                  />
                  <button
                    style={styles.sortBtn}
                    onClick={() => setSortOrder(order => order === 'az' ? 'za' : 'az')}
                  >
                    {sortOrder === 'az' ? 'A -> Z' : 'Z -> A'}
                  </button>
                </div>

                {status && typeof status === 'object' && (
                  <div style={styles.gridNotice}>
                    <div style={status.error ? styles.errorMsg : styles.successMsg}>
                      {status.error || status.message || 'Saved'}
                    </div>
                  </div>
                )}

                <div className="conn-grid">
                  {gridIsEmpty && (
                    <div style={styles.gridEmptyState}>
                      {savedConnections.length === 0 && schemaPlans.length === 0
                        ? 'No saved items yet. Create a connection or schema plan from the sidebar.'
                        : 'No connections match your filters.'}
                    </div>
                  )}
                  {filteredSorted.map(conn => (
                    <ConnCard
                      key={conn.id}
                      conn={conn}
                      typesByConnection={typesByConnection}
                      disabled={status === 'connecting'}
                      connecting={connectingConnectionId === conn.id}
                      onConnect={e => {
                        e.stopPropagation()
                        handleQuickConnect(conn)
                      }}
                      onEdit={e => {
                        e.stopPropagation()
                        navigateWithUnsavedGuard(() => conn.type === 'group' ? loadSavedGroup(conn) : loadSavedConn(conn))
                      }}
                      onDelete={e => requestDeleteConn(e, conn)}
                      onTogglePin={e => handleTogglePin(e, conn)}
                    />
                  ))}
                  {filteredSchemaPlans.map(plan => (
                    <SchemaPlanCard
                      key={plan.id}
                      plan={plan}
                      onOpen={() => onOpenSchemaPlan?.(plan)}
                      onDelete={e => {
                        e.stopPropagation()
                        setPendingDeleteSchemaPlan(plan)
                      }}
                    />
                  ))}
                </div>
              </>
            ) : centerMode === 'new-schema-plan' ? (
              <>
                <div style={styles.formNav}>
                  <button className="connection-back" onClick={() => resetFormStateForGrid()}>
                    ← Back to connections
                  </button>
                </div>
                <div style={styles.rightSection}>
                  <label style={styles.sectionLabel}>NEW SCHEMA PLAN</label>
                  <p style={styles.pickerDesc}>
                    Name the schema plan, then use the planner to design tables and relationships.
                  </p>
                  <div style={{ marginBottom: 16 }}>
                    <label style={styles.sectionLabel}>PLAN NAME</label>
                    <input
                      style={styles.connectionNameInput}
                      type="text"
                      placeholder="e.g. Customer analytics schema"
                      value={schemaPlanName}
                      onChange={e => setSchemaPlanName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleCreateSchemaPlan()
                      }}
                    />
                  </div>
                  {status && typeof status === 'object' && (
                    <div style={status.error ? styles.errorMsg : styles.successMsg}>
                      {status.error || status.message || 'Saved'}
                    </div>
                  )}
                  <div style={styles.actions}>
                    <button
                      style={{ ...styles.connectBtn, flex: '0 0 auto' }}
                      onClick={handleCreateSchemaPlan}
                      disabled={busy || !schemaPlanName.trim()}
                    >
                      {creatingSchemaPlan ? 'Creating...' : 'Create schema plan'}
                    </button>
                  </div>
                </div>
              </>
            ) : (centerMode === 'new-group' || centerMode === 'edit-group') ? (
              <>
                <div style={styles.formNav}>
                  <button className="connection-back" onClick={() => navigateWithUnsavedGuard(() => resetFormStateForGrid())}>
                    ← Back to connections
                  </button>
                </div>
                <div style={styles.rightSection}>
                  <label style={styles.sectionLabel}>
                    {editingGroupId ? 'EDIT CONNECTION GROUP' : 'NEW CONNECTION GROUP'}
                  </label>
                <p style={styles.pickerDesc}>
                  Select 2 or more saved databases to group together.
                </p>
                <div style={{ marginBottom: 16 }}>
                  <label style={styles.sectionLabel}>GROUP NAME</label>
                  <div style={styles.connectionDetailsRow}>
                    <input
                      style={styles.connectionNameInput}
                      type="text"
                      placeholder="e.g. Prod + Analytics"
                      value={groupName}
                      onChange={e => {
                        setGroupName(e.target.value)
                        setGroupNameEdited(true)
                      }}
                    />
                    <div ref={colorPickerRef} style={styles.colorPickerWrap}>
                      <button
                        type="button"
                        style={styles.colorPickerBtn}
                        onClick={() => setColorPickerOpen(open => !open)}
                        aria-label="Choose connection color"
                        aria-expanded={colorPickerOpen}
                      >
                        <span
                          style={{
                            ...styles.colorPreview,
                            ...(connectionColor ? { background: connectionColor, borderColor: connectionColor } : {})
                          }}
                        />
                        <span style={styles.colorPickerLabel}>
                          {connectionColor ? connectionColorLabel(connectionColor) : 'Assigned Color'}
                        </span>
                      </button>
                      {colorPickerOpen && (
                        <div style={styles.colorPopover}>
                          <button
                            type="button"
                            style={{
                              ...styles.colorDefaultBtn,
                              ...(!connectionColor ? styles.colorDefaultBtnActive : {})
                            }}
                            onClick={() => handleSelectConnectionColor('')}
                          >
                            <span style={styles.colorDefaultPreview} />
                            Default
                          </button>
                          <div style={styles.colorGrid}>
                            {CONNECTION_COLORS.map(option => (
                              <button
                                key={option.value}
                                type="button"
                                style={{
                                  ...styles.colorSwatch,
                                  background: option.value,
                                  ...(connectionColor === option.value ? styles.colorSwatchActive : {})
                                }}
                                onClick={() => handleSelectConnectionColor(option.value)}
                                title={option.label}
                                aria-label={`Use ${option.label} connection color`}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <label style={styles.sectionLabel}>SELECT DATABASES</label>
                <div style={styles.groupSelectList}>
                  {groupEligibleConns.length === 0 && (
                    <p style={styles.pickerDesc}>No saved SQL database connections yet. Add some first.</p>
                  )}
                  {groupEligibleConns.map(conn => {
                    const selected = selectedGroupIds.has(conn.id)
                    return (
                      <div
                        key={conn.id}
                        style={{
                          ...styles.groupSelectItem,
                          ...(selected ? styles.groupSelectItemActive : {})
                        }}
                        onClick={() => handleToggleGroupSelection(conn.id)}
                      >
                        <span style={{ ...styles.connItemIcon, ...getConnectionIconStyle(conn, selected) }}>
                          <DbIcon />
                        </span>
                        <div style={styles.connItemInfo}>
                          <span style={styles.connItemName}>{connectionDisplayName(conn)}</span>
                          <span style={styles.connItemMeta}>
                            {conn.type === 'sqlite' ? (conn.filePath || 'Local SQLite file') : (conn.type === 'd1' ? conn.databaseId : conn.database || 'Saved database connection')}
                          </span>
                        </div>
                        {selected && (
                          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="var(--color-accent)" strokeWidth="2">
                            <path d="M2.5 7l3.5 3.5 5.5-6" strokeLinecap="round" strokeLinejoin="round"/>
                          </svg>
                        )}
                      </div>
                    )
                  })}
                </div>

                {status && typeof status === 'object' && (
                  <div style={status.error ? styles.errorMsg : styles.successMsg}>
                    {status.error || status.message || 'Saved'}
                  </div>
                )}

                <div style={styles.actions}>
                  <button
                    style={styles.testBtn}
                    onClick={handleSaveGroup}
                    disabled={busy || !groupName.trim() || selectedGroupIds.size < 2}
                  >
                    {status === 'saving' ? 'Saving…' : (editingGroupId ? 'Save changes' : 'Create group')}
                  </button>
                  {editingGroupId && (
                    <button
                      style={{ ...styles.connectBtn, ...(selectedGroupIds.size < 2 ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}
                      onClick={handleConnectGroup}
                      disabled={busy || selectedGroupIds.size < 2}
                    >
                      {status === 'connecting' ? 'Connecting…' : 'Connect'}
                    </button>
                  )}
                </div>
                </div>
              </>
            ) : centerMode === 'new-connection' && newConnDbStep === 'picker' ? (
              <>
                <div style={styles.formNav}>
                  <button className="connection-back" onClick={() => resetFormStateForGrid()}>
                    ← Back to connections
                  </button>
                </div>
                <div style={styles.rightSection}>
                  <div style={styles.sectionLabel}>New connection</div>
                  <h2 className="db-picker-heading" id="db-picker-heading">Choose a database type</h2>
                  <div className="db-picker-grid" role="group" aria-labelledby="db-picker-heading">
                    {CONNECTION_TYPES.map(({ id, label, logo }) => (
                      <button
                        key={id}
                        type="button"
                        className="db-picker-card"
                        onClick={() => {
                          setSelectedType(id)
                          setCreds(getEmptyCredsForType(id))
                          setMode('fields')
                          setNewConnDbStep('form')
                        }}
                      >
                        <img className={`db-logo-${id}`} src={logo} alt="" draggable={false} />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div style={styles.formNav}>
                  <button
                    className="connection-back"
                    onClick={() => editingId
                      ? navigateWithUnsavedGuard(() => resetFormStateForGrid())
                      : resetFormStateForGrid()}
                  >
                    ← Back to connections
                  </button>
                  {editingId === null && (
                    <button className="connection-back" onClick={() => {
                      setNewConnDbStep('picker')
                      setTrimNotice(null)
                      setStatus(null)
                    }}>← Back to database type</button>
                  )}
                </div>

                <div style={styles.rightSection}>
                  <label style={styles.sectionLabel}>DATABASE CONNECTION</label>

                  <div style={{ marginBottom: 16 }}>
                    <label style={styles.sectionLabel}>CONNECTION NAME</label>
                    <div style={styles.connectionDetailsRow}>
                      <input
                        style={styles.connectionNameInput}
                        type="text"
                        placeholder={namePlaceholder}
                        value={connName}
                        onChange={e => setConnName(e.target.value)}
                      />
                      <div ref={colorPickerRef} style={styles.colorPickerWrap}>
                        <button
                          type="button"
                          style={styles.colorPickerBtn}
                          onClick={() => setColorPickerOpen(open => !open)}
                          aria-label="Choose connection color"
                          aria-expanded={colorPickerOpen}
                        >
                          <span
                            style={{
                              ...styles.colorPreview,
                              ...(connectionColor ? { background: connectionColor, borderColor: connectionColor } : {})
                            }}
                          />
                          <span style={styles.colorPickerLabel}>
                            {connectionColor ? connectionColorLabel(connectionColor) : 'Assigned Color'}
                          </span>
                        </button>
                        {colorPickerOpen && (
                          <div style={styles.colorPopover}>
                            <button
                              type="button"
                              style={{
                                ...styles.colorDefaultBtn,
                                ...(!connectionColor ? styles.colorDefaultBtnActive : {})
                              }}
                              onClick={() => handleSelectConnectionColor('')}
                            >
                              <span style={styles.colorDefaultPreview} />
                              Default
                            </button>
                            <div style={styles.colorGrid}>
                              {CONNECTION_COLORS.map(option => (
                                <button
                                  key={option.value}
                                  type="button"
                                  style={{
                                    ...styles.colorSwatch,
                                    background: option.value,
                                    ...(connectionColor === option.value ? styles.colorSwatchActive : {})
                                  }}
                                  onClick={() => handleSelectConnectionColor(option.value)}
                                  title={option.label}
                                  aria-label={`Use ${option.label} connection color`}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                      {nameChanged && (
                        <button
                          style={styles.saveNameBtn}
                          onClick={handleSaveName}
                          disabled={busy}
                        >
                          {status === 'savingName' ? 'Saving…' : 'Save name'}
                        </button>
                      )}
                    </div>
                  </div>

                  {!['sqlite', 'd1'].includes(activeType) && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                      <div style={styles.modeToggle}>
                        <button
                          style={{ ...styles.modeBtn, ...(mode === 'fields' ? styles.modeBtnActive : {}) }}
                          onClick={() => setMode('fields')}
                        >Fields</button>
                        <button
                          style={{ ...styles.modeBtn, ...(mode === 'string' ? styles.modeBtnActive : {}) }}
                          onClick={() => setMode('string')}
                        >Connection string</button>
                      </div>
                    </div>
                  )}

                  {!['sqlite', 'd1'].includes(activeType) && mode === 'string' ? (
                    <div style={styles.apiRow}>
                      <input
                        style={{ ...styles.input, fontFamily: 'monospace', fontSize: 12 }}
                        type={showConnectionString ? 'text' : 'password'}
                        placeholder={activeType === 'redis'
                          ? 'redis://username:password@host:6379/0'
                          : activeType === 'mysql'
                          ? 'mysql://user:password@host:3306/database'
                          : activeType === 'redshift'
                          ? 'redshift://admin:password@cluster.region.redshift.amazonaws.com:5439/dev'
                          : 'postgresql://user:password@host:5432/database'}
                        value={connString}
                        onChange={e => setConnString(e.target.value)}
                        spellCheck={false}
                      />
                      <button style={styles.toggleBtn} onClick={() => setShowConnectionString(v => !v)}>
                        {showConnectionString ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  ) : (
                    <div style={styles.grid}>
                      {fields.map(f => (
                        <div key={f.key} style={styles.field}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <label htmlFor={`connection-${f.key}`} style={styles.fieldLabel}>{f.label}</label>
                            {activeType === 'd1' && <span className="d1-field-help">
                              <button type="button" className="d1-help-icon" aria-label={`Help with ${f.label}`} aria-describedby={`d1-help-${f.key}`}>?</button>
                              <span className="d1-help-popover" id={`d1-help-${f.key}`} role="tooltip">
                                {D1_HELP[f.key].text}
                                <a href={D1_HELP[f.key].url} onClick={async event => { event.preventDefault(); const result = await window.api.d1OpenHelp(f.key); if (!result.ok) setStatus({ error: result.error || 'Could not open help.' }) }}>{D1_HELP[f.key].link} ↗</a>
                              </span>
                            </span>}
                          </div>
                          {f.type === 'password' ? (
                            <div style={styles.apiRow}>
                              <input
                                style={styles.input}
                                id={`connection-${f.key}`}
                                type={showPassword ? 'text' : 'password'}
                                placeholder={f.placeholder}
                                value={creds[f.key] ?? ''}
                                onChange={e => updateCred(f.key, e.target.value)}
                              />
                              <button
                                type="button"
                                style={styles.toggleBtn}
                                onClick={() => setShowPassword(v => !v)}
                              >
                                {showPassword ? 'Hide' : 'Show'}
                              </button>
                            </div>
                          ) : (
                            <input
                              style={styles.input}
                              id={`connection-${f.key}`}
                              type={f.type}
                              placeholder={f.placeholder}
                              value={creds[f.key] ?? ''}
                              onChange={e => updateCred(f.key, e.target.value)}
                            />
                          )}
                        </div>
                      ))}
                      {activeType === 'sqlite' && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                          <button
                            type="button"
                            style={styles.testBtn}
                            onClick={async () => {
                              const result = await window.api.openSqliteFile()
                              if (result?.ok) updateCred('filePath', result.filePath)
                            }}
                          >
                            Browse…
                          </button>
                          <button
                            type="button"
                            style={styles.testBtn}
                            onClick={async () => {
                              const result = await window.api.createSqliteFile()
                              if (result?.ok) updateCred('filePath', result.filePath)
                            }}
                          >
                            Create…
                          </button>
                        </div>
                      )}
                      {!['sqlite', 'd1'].includes(activeType) && (
                        <div style={styles.field}>
                          <label style={styles.fieldLabel}>SSL</label>
                          <label style={styles.checkRow}>
                            <input
                              type="checkbox"
                              checked={creds.ssl}
                              onChange={e => updateCred('ssl', e.target.checked)}
                              style={{ accentColor: 'var(--color-accent)' }}
                            />
                            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Enable SSL</span>
                          </label>
                          {creds.ssl && activeType !== 'redis' && (
                              <label style={{ ...styles.checkRow, marginTop: 6 }}>
                                <input
                                  type="checkbox"
                                  checked={creds.sslVerify === true}
                                  onChange={e => updateCred('sslVerify', e.target.checked)}
                                  style={{ accentColor: 'var(--color-accent)' }}
                                />
                                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Verify certificate</span>
                              </label>
                          )}
                          {!creds.ssl && creds.host && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(creds.host) && (
                            <p style={styles.sslHelp}>SSL is off. Use SSL for encrypted connections to remote databases.</p>
                          )}
                          {creds.ssl && activeType !== 'redis' && !creds.sslVerify && (
                            <p style={styles.sslHelp}>Certificate verification is off. The server’s identity will not be checked.</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {trimNotice && (
                  <div style={styles.warningMsg}>{trimNotice}</div>
                )}

                {status && typeof status === 'object' && (
                  <div style={status.error ? styles.errorMsg : styles.successMsg}>
                    {status.error || status.message || 'Connection successful'}
                  </div>
                )}

                {editingId && activeType !== 'sqlite' && (
                  <div style={{ marginBottom: 16 }}>
                    <button style={styles.testBtn} onClick={() => setProfileDownloadOpen(true)} disabled={busy || hasUnsavedChanges()}>
                      Download connection profile
                    </button>
                    <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 8 }}>
                      {hasUnsavedChanges() ? 'Save your changes before downloading. ' : ''}
                      Includes your password or API token as plain text. Store and transfer securely.
                    </p>
                  </div>
                )}
                <div style={styles.actions}>
                  <button style={styles.testBtn} onClick={handleTest} disabled={busy}>
                    {status === 'testing' ? 'Testing…' : 'Test connection'}
                  </button>
                  <button
                    style={styles.testBtn}
                    onClick={handleSaveConnection}
                    disabled={busy}
                  >
                    {status === 'saving' ? 'Saving…' : 'Save connection'}
                  </button>
                  <button
                    style={styles.connectBtn}
                    onClick={handleConnect}
                    disabled={busy}
                  >
                    {status === 'connecting' ? 'Connecting…' : 'Save and connect'}
                  </button>
                </div>
              </>
            )}

          </div>
        </div>

      </div>
      {pendingNavigation && (
        <div style={styles.modalBackdrop}>
          <div style={styles.confirmModal} className="titlebar-no-drag">
            <div style={styles.modalHeader}>
              <div>
                <div style={styles.modalTitle}>Unsaved changes</div>
                <div style={styles.modalSubtitle}>Save your changes before leaving this editor.</div>
              </div>
              <button
                type="button"
                style={styles.modalCloseBtn}
                onClick={closeUnsavedPrompt}
                title="Close"
                aria-label="Close unsaved changes prompt"
              >
                ×
              </button>
            </div>
            <div style={styles.modalActions}>
              <button style={styles.testBtn} onClick={closeUnsavedPrompt}>
                Stay editing
              </button>
              <button style={{ ...styles.testBtn, ...styles.dangerBtn }} onClick={discardUnsavedAndContinue}>
                Discard
              </button>
              <button style={{ ...styles.connectBtn, flex: '0 0 auto', boxShadow: 'none' }} onClick={saveUnsavedAndContinue} disabled={busy}>
                {status === 'saving' ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingDeleteConnection && (
        <div
          style={styles.modalBackdrop}
          onMouseDown={e => {
            if (e.target === e.currentTarget) closeDeletePrompt()
          }}
        >
          <div style={styles.confirmModal} className="titlebar-no-drag">
            <div style={styles.modalHeader}>
              <div>
                <div style={styles.modalTitle}>Delete connection</div>
                <div style={styles.deleteModalSubtitle}>
                  Delete "{connectionDisplayName(pendingDeleteConnection)}"? This cannot be undone.
                </div>
              </div>
              <button
                type="button"
                style={styles.modalCloseBtn}
                onClick={closeDeletePrompt}
                title="Close"
                aria-label="Close delete confirmation"
                disabled={deletingConnection}
              >
                ×
              </button>
            </div>
            <div style={styles.modalActions}>
              <button style={styles.testBtn} onClick={closeDeletePrompt} disabled={deletingConnection}>
                Cancel
              </button>
              <button
                style={{ ...styles.testBtn, ...styles.dangerBtn }}
                onClick={confirmDeleteConn}
                disabled={deletingConnection}
              >
                {deletingConnection ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingDeleteSchemaPlan && (
        <div
          style={styles.modalBackdrop}
          onMouseDown={e => {
            if (e.target === e.currentTarget) closeDeleteSchemaPlanPrompt()
          }}
        >
          <div style={styles.confirmModal} className="titlebar-no-drag">
            <div style={styles.modalHeader}>
              <div>
                <div style={styles.modalTitle}>Delete schema plan</div>
                <div style={styles.deleteModalSubtitle}>
                  Delete "{pendingDeleteSchemaPlan.name || 'Untitled schema plan'}"? This cannot be undone.
                </div>
              </div>
              <button
                type="button"
                style={styles.modalCloseBtn}
                onClick={closeDeleteSchemaPlanPrompt}
                title="Close"
                aria-label="Close delete confirmation"
                disabled={deletingSchemaPlan}
              >
                ×
              </button>
            </div>
            <div style={styles.modalActions}>
              <button style={styles.testBtn} onClick={closeDeleteSchemaPlanPrompt} disabled={deletingSchemaPlan}>
                Cancel
              </button>
              <button
                style={{ ...styles.testBtn, ...styles.dangerBtn }}
                onClick={confirmDeleteSchemaPlan}
                disabled={deletingSchemaPlan}
              >
                {deletingSchemaPlan ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {profileDownloadOpen && <ConnectionProfileDownloadDialog
        connectionName={connName}
        supportsCommands={activeType !== 'redis'}
        onDownload={handleExportProfile}
        onClose={() => setProfileDownloadOpen(false)}
      />}
      {apiKeyModalOpen && (
        <div
          style={styles.modalBackdrop}
          onMouseDown={e => {
            if (e.target === e.currentTarget) closeApiKeyModal()
          }}
        >
          <div style={styles.keyModal} className="titlebar-no-drag">
            <div style={styles.modalHeader}>
              <div>
                <div style={styles.modalTitle}>Anthropic API Key</div>
                <div style={styles.modalSubtitle}>Paste your Claude API key to enable chat.</div>
              </div>
              <button
                type="button"
                style={styles.modalCloseBtn}
                onClick={closeApiKeyModal}
                title="Close"
                aria-label="Close Anthropic API key settings"
              >
                ×
              </button>
            </div>

            <div style={styles.modalStatusRow}>
              <span style={{ ...styles.apiKeyStatusBadge, ...apiKeyEntryButtonStyle(hasApiKey, apiKeyError) }}>
                {apiKeyEntryLabel(hasApiKey, apiKeyError)}
              </span>
            </div>

            <div style={styles.keyForm}>
              <label style={styles.sectionLabel}>CLAUDE API KEY</label>
              <div style={styles.apiRow}>
                <input
                  style={styles.input}
                  type={showApiKey ? 'text' : 'password'}
                  placeholder="sk-ant-..."
                  value={modalApiKey}
                  onChange={e => {
                    setModalApiKey(e.target.value)
                    setApiKeyError(null)
                    setConfirmRemoveApiKey(false)
                  }}
                />
                <button style={styles.toggleBtn} onClick={() => setShowApiKey(v => !v)}>
                  {showApiKey ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {apiKeyError && <div style={styles.errorMsg}>{apiKeyError}</div>}

            <div style={styles.modalActions}>
              {hasApiKey && (
                <button
                  style={{ ...styles.testBtn, ...styles.dangerBtn }}
                  onClick={handleClearApiKey}
                  disabled={apiKeySaving}
                >
                  {confirmRemoveApiKey ? 'Are you sure?' : 'Remove key'}
                </button>
              )}
              <button
                style={{ ...styles.connectBtn, flex: '0 0 auto', boxShadow: 'none' }}
                onClick={handleSaveApiKey}
                disabled={apiKeySaving || !modalApiKey.trim()}
              >
                {apiKeySaving ? 'Checking...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const styles = {
  root: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--color-canvas)',
    overflow: 'hidden'
  },
  shell: {
    flex: 1,
    display: 'flex',
    overflow: 'hidden',
    margin: 'clamp(10px, 3vw, 20px) clamp(12px, 3.5vw, 24px) clamp(12px, 3.5vw, 24px)',
    borderRadius: 'var(--border-radius-xl)',
    boxShadow: 'var(--shadow-island)',
    border: '1px solid var(--color-glass-border)',
    background: 'var(--color-background-primary)'
  },

  // Left panel
  leftPanel: {
    width: 'clamp(176px, 28vw, 260px)',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    borderRight: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    borderRadius: 'var(--border-radius-xl) 0 0 var(--border-radius-xl)',
    padding: 'clamp(16px, 3vw, 24px) clamp(10px, 2vw, 16px) 16px',
    overflowY: 'auto'
  },
  leftHeader: {
    display: 'flex',
    alignItems: 'center',
    marginBottom: 10
  },
  logo: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flex: 1
  },
  logoDot: {
    width: 28,
    height: 28,
    borderRadius: 9,
    background: 'var(--color-accent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0
  },
  logoImage: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block'
  },
  logoText: {
    fontSize: 15,
    fontWeight: 600,
    color: 'var(--color-text-primary)'
  },
  themeBtn: {
    width: 26,
    height: 26,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    flexShrink: 0
  },
  leftSubtitle: {
    fontSize: 11.5,
    color: 'var(--color-text-tertiary)',
    lineHeight: 1.6,
    marginBottom: 20
  },
  connItemIcon: {
    width: 30,
    height: 30,
    borderRadius: 'var(--border-radius-sm)',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-tertiary)',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  connItemIconActive: {
    color: 'var(--color-accent)',
    background: 'var(--color-accent-light)',
    borderColor: 'var(--color-accent-border)'
  },
  connItemInfo: {
    flex: 1,
    minWidth: 0
  },
  connItemName: {
    display: 'block',
    fontSize: 12.5,
    fontWeight: 500,
    color: 'var(--color-text-primary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  connItemMeta: {
    display: 'block',
    fontSize: 10.5,
    color: 'var(--color-text-tertiary)',
    marginTop: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  newConnPlus: {
    fontSize: 16,
    lineHeight: 1,
    color: 'var(--color-accent)'
  },
  homeIcon: {
    width: 16,
    lineHeight: 1,
    color: 'var(--color-accent)',
    textAlign: 'center',
    fontSize: 14
  },
  sidebarActions: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    marginTop: 12
  },
  sidebarActionBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '10px 12px',
    borderRadius: 'var(--border-radius-md)',
    border: '0.5px solid var(--color-border-secondary)',
    background: 'var(--color-background-primary)',
    fontSize: 12.5,
    fontWeight: 500,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    width: '100%',
    justifyContent: 'flex-start'
  },
  sidebarActionBtnActive: {
    background: 'var(--color-accent)',
    color: '#fff',
    borderColor: 'var(--color-accent)'
  },

  // Right panel
  rightPanel: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden'
  },
  rightScroll: {
    containerType: 'inline-size',
    flex: 1,
    overflowY: 'auto',
    padding: 'clamp(18px, 4vw, 32px) clamp(16px, 5vw, 36px) 32px'
  },
  rightSection: {
    marginBottom: 22
  },
  keysHeader: {
    display: 'flex',
    alignItems: 'stretch',
    gap: 18,
    marginBottom: 24
  },
  keyStatusSection: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 8
  },
  keyHeaderSplitter: {
    alignSelf: 'stretch',
    width: 1,
    background: 'var(--color-border-tertiary)'
  },
  keyEntryBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: '8px 12px',
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'inherit',
    minWidth: 116
  },
  keyEntryText: {
    whiteSpace: 'nowrap'
  },
  apiKeyStatusBadge: {
    fontSize: 11,
    fontWeight: 600,
    borderRadius: 5,
    padding: '2px 7px',
    whiteSpace: 'nowrap'
  },
  rightDivider: {
    borderTop: '0.5px solid var(--color-border-tertiary)',
    marginBottom: 22
  },
  gridHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
    flexWrap: 'wrap'
  },
  filterTabs: {
    display: 'flex',
    gap: 2,
    flexShrink: 0,
    padding: 2,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    maxWidth: '100%',
    overflowX: 'auto'
  },
  filterTab: {
    padding: '5px 10px',
    border: 'none',
    borderRadius: 7,
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontWeight: 500,
    fontFamily: 'inherit',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  filterTabActive: {
    background: 'var(--color-accent)',
    color: '#fff',
    boxShadow: '0 2px 7px rgba(37,99,235,0.28)'
  },
  sortBtn: {
    flexShrink: 0,
    padding: '8px 12px',
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap'
  },
  gridNotice: {
    marginBottom: 2
  },
  connCard: {
    position: 'relative',
    overflow: 'hidden',
    minHeight: 158,
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-lg)',
    background: 'var(--color-background-secondary)',
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    transition: 'border-color 0.12s, box-shadow 0.12s'
  },
  connCardTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  connCardTopControls: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 7,
    minWidth: 0
  },
  connCardIcon: {
    width: 32,
    height: 32,
    borderRadius: 'var(--border-radius-md)',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  connCardName: {
    fontWeight: 600,
    fontSize: 13,
    lineHeight: 1.28,
    color: 'var(--color-text-primary)',
    marginTop: 12,
    overflow: 'hidden',
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflowWrap: 'anywhere'
  },
  connCardMeta: {
    fontSize: 11,
    color: 'var(--color-text-secondary)',
    marginTop: 3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  connCardBadge: {
    fontSize: 10,
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 4,
    padding: '2px 6px',
    display: 'inline-block',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '100%'
  },
  connCardDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 7,
    border: '0.5px solid var(--color-border-secondary)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-error-text)',
    fontSize: 13,
    lineHeight: '30px',
    cursor: 'pointer',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    fontFamily: 'inherit'
  },
  connCardPinBtn: {
    width: 32,
    height: 32,
    borderRadius: 7,
    border: '0.5px solid var(--color-border-secondary)',
    background: 'var(--color-background-primary)',
    color: '#ca8a04',
    cursor: 'pointer',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    fontFamily: 'inherit'
  },
  connCardPinBtnActive: {
    color: '#ca8a04',
    border: '0.5px solid rgba(202, 138, 4, 0.45)',
    background: 'rgba(202, 138, 4, 0.12)'
  },
  connCardActions: {
    display: 'flex',
    gap: 8,
    marginTop: 'auto',
    paddingTop: 16,
    flexWrap: 'wrap'
  },
  cardConnectBtn: {
    flex: '1 1 58px',
    padding: '7px 10px',
    background: 'var(--color-accent)',
    border: 'none',
    borderRadius: 'var(--border-radius-md)',
    fontSize: 12,
    fontWeight: 500,
    color: '#fff',
    cursor: 'pointer',
    fontFamily: 'inherit',
    minWidth: 0
  },
  cardEditBtn: {
    flex: '1 1 48px',
    padding: '7px 10px',
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    minWidth: 0
  },
  gridEmptyState: {
    gridColumn: '1 / -1',
    textAlign: 'center',
    color: 'var(--color-text-tertiary)',
    padding: '48px 0',
    fontSize: 13
  },
  sectionLabel: {
    display: 'block',
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    letterSpacing: '0.07em',
    textTransform: 'uppercase',
    marginBottom: 10
  },
  pickerDesc: {
    fontSize: 12.5,
    color: 'var(--color-text-secondary)',
    lineHeight: 1.5,
    marginTop: 0,
    marginBottom: 14
  },
  formNav: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    marginBottom: 16
  },
  modeToggle: {
    display: 'flex',
    gap: 2,
    background: 'var(--color-background-secondary)',
    borderRadius: 'var(--border-radius-md)',
    padding: 2,
    border: '0.5px solid var(--color-border-secondary)'
  },
  modeBtn: {
    padding: '3px 10px',
    borderRadius: 7,
    border: 'none',
    background: 'none',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'background 0.1s'
  },
  modeBtnActive: {
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
    gap: '10px 14px'
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5
  },
  fieldLabel: {
    fontSize: 11,
    color: 'var(--color-text-secondary)',
    fontWeight: 500
  },
  input: {
    padding: '8px 11px',
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    fontSize: 13,
    color: 'var(--color-text-primary)',
    background: 'var(--color-background-secondary)',
    outline: 'none',
    fontFamily: 'inherit',
    width: '100%',
    transition: 'border-color 0.15s'
  },
  connectionDetailsRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    marginTop: 6,
    flexWrap: 'wrap'
  },
  connectionNameInput: {
    padding: '8px 11px',
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    fontSize: 13,
    color: 'var(--color-text-primary)',
    background: 'var(--color-background-secondary)',
    outline: 'none',
    fontFamily: 'inherit',
    flex: '1 1 220px',
    maxWidth: 360,
    minWidth: 0,
    transition: 'border-color 0.15s'
  },
  colorPickerWrap: {
    position: 'relative',
    flex: '0 0 auto'
  },
  colorPickerBtn: {
    height: 35,
    minWidth: 148,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '7px 10px',
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  colorPreview: {
    width: 14,
    height: 14,
    borderRadius: 4,
    background: 'var(--color-background-primary)',
    border: '1px solid var(--color-border-secondary)',
    flexShrink: 0
  },
  colorPickerLabel: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  colorPopover: {
    position: 'absolute',
    top: 41,
    right: 0,
    zIndex: 20,
    width: 214,
    padding: 10,
    border: '1px solid var(--color-glass-border)',
    borderTop: '1px solid var(--color-glass-border-top)',
    borderRadius: 'var(--border-radius-lg)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-island-sm)'
  },
  colorDefaultBtn: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 7px',
    marginBottom: 8,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  colorDefaultBtnActive: {
    color: 'var(--color-accent)',
    borderColor: 'var(--color-accent-border)',
    background: 'var(--color-accent-light)'
  },
  colorDefaultPreview: {
    width: 14,
    height: 14,
    borderRadius: 4,
    border: '1px solid var(--color-border-secondary)',
    background: 'linear-gradient(135deg, var(--color-background-primary) 0 45%, var(--color-border-secondary) 45% 55%, var(--color-background-primary) 55% 100%)'
  },
  colorGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(5, 1fr)',
    gap: 7
  },
  colorSwatch: {
    width: 28,
    height: 28,
    borderRadius: 7,
    border: '1px solid transparent',
    cursor: 'pointer',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.35)'
  },
  colorSwatchActive: {
    outline: '2px solid var(--color-text-primary)',
    outlineOffset: 2
  },
  apiRow: {
    display: 'flex',
    gap: 8,
    minWidth: 0
  },
  maskedKey: {
    fontSize: 11.5,
    color: 'var(--color-text-tertiary)'
  },
  toggleBtn: {
    padding: '7px 12px',
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    fontSize: 12,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    fontFamily: 'inherit'
  },
  checkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    cursor: 'pointer'
  },
  sslHelp: {
    fontSize: 11.5,
    color: 'var(--color-warning-text)',
    lineHeight: 1.45,
    margin: '8px 0 0'
  },
  groupSelectList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    marginTop: 6,
    marginBottom: 16
  },
  groupSelectItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '10px 12px',
    borderRadius: 'var(--border-radius-md)',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    cursor: 'pointer'
  },
  groupSelectItemActive: {
    border: '0.5px solid var(--color-accent-border)',
    background: 'var(--color-accent-light)'
  },
  saveNameBtn: {
    padding: '6px 10px',
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    fontFamily: 'inherit'
  },
  errorMsg: {
    fontSize: 12,
    color: 'var(--color-error-text)',
    background: 'var(--color-error-bg)',
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 'var(--border-radius-md)',
    padding: '8px 12px',
    marginBottom: 14
  },
  successMsg: {
    fontSize: 12,
    color: 'var(--color-success-text)',
    background: 'var(--color-success-bg)',
    border: '0.5px solid var(--color-success-border)',
    borderRadius: 'var(--border-radius-md)',
    padding: '8px 12px',
    marginBottom: 14
  },
  warningMsg: {
    fontSize: 12,
    color: 'var(--color-warning-text)',
    background: 'var(--color-warning-bg)',
    border: '0.5px solid var(--color-warning-border)',
    borderRadius: 'var(--border-radius-md)',
    padding: '8px 12px',
    marginBottom: 14
  },
  actions: {
    display: 'flex',
    gap: 10,
    marginTop: 8
  },
  testBtn: {
    padding: '9px 18px',
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    fontSize: 13,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  dangerBtn: {
    color: 'var(--color-error-text)',
    background: 'var(--color-error-bg)',
    border: '1px solid var(--color-error-border)'
  },
  connectBtn: {
    flex: 1,
    padding: '9px 18px',
    background: 'var(--color-accent)',
    border: 'none',
    borderRadius: 'var(--border-radius-md)',
    fontSize: 13,
    fontWeight: 500,
    color: 'white',
    cursor: 'pointer',
    fontFamily: 'inherit',
    boxShadow: '0 2px 8px rgba(37,99,235,0.3)'
  },
  disabledInline: {
    opacity: 0.5,
    cursor: 'not-allowed'
  },
  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 50,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    background: 'rgba(15, 23, 42, 0.28)',
    backdropFilter: 'blur(4px)'
  },
  keyModal: {
    width: 'min(520px, 100%)',
    borderRadius: 'var(--border-radius-xl)',
    border: '1px solid var(--color-glass-border)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-island)',
    padding: 20
  },
  confirmModal: {
    width: 'min(460px, 100%)',
    borderRadius: 'var(--border-radius-xl)',
    border: '1px solid var(--color-glass-border)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-island)',
    padding: 20
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    marginBottom: 18
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: 'var(--color-text-primary)'
  },
  modalSubtitle: {
    fontSize: 12.5,
    color: 'var(--color-text-tertiary)',
    marginTop: 4,
    lineHeight: 1.4
  },
  deleteModalSubtitle: {
    fontSize: 12.5,
    color: 'var(--color-text-primary)',
    paddingTop: 8,
    lineHeight: 1.4
  },
  modalCloseBtn: {
    width: 26,
    height: 26,
    borderRadius: 'var(--border-radius-md)',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontSize: 17,
    lineHeight: '24px',
    padding: 0,
    fontFamily: 'inherit'
  },
  modalStatusRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16
  },
  keyForm: {
    marginBottom: 14
  },
  modalActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4
  }
}
