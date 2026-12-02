import { useEffect, useMemo, useRef, useState } from 'react'
import TableViewerModal from './TableViewerModal'

function tableLabel(table) {
  return table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name
}

function ObjectTypeIcon({ table }) {
  const isMaterialized = table?.type === 'materialized_view'
  const isView = table?.type === 'view' || isMaterialized
  const label = isMaterialized ? 'Materialized view' : isView ? 'View' : 'Table'
  const iconStyle = {
    ...styles.objectIcon,
    ...(isMaterialized ? styles.objectIconMaterializedView : isView ? styles.objectIconView : styles.objectIconTable)
  }

  return (
    <span style={iconStyle} title={label} aria-label={label}>
      {isView ? (
        <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
          {isMaterialized && <path d="M3 2.2h8" opacity="0.55" />}
          <path d="M1.8 4.2h3.7l1-1.4h5.7" />
          <path d="M1.8 4.2h10.4v6.2a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2z" />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.8 4.2h3.7l1-1.4h5.7" />
          <path d="M1.8 4.2h10.4v6.2a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2z" />
        </svg>
      )}
    </span>
  )
}

function SchemaIcon() {
  return (
    <span style={styles.schemaIcon} title="Schema" aria-label="Schema">
      <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.1 4.9h3.2l.8-1.1h4.4" opacity="0.55" />
        <path d="M3.1 4.9h8.4v5.2a1 1 0 0 1-1 1H4.1a1 1 0 0 1-1-1z" opacity="0.55" />
        <path d="M1.7 3.5h3.4l.9-1.2h5.8" />
        <path d="M1.7 3.5h10.6v5.8a1.1 1.1 0 0 1-1.1 1.1H2.8a1.1 1.1 0 0 1-1.1-1.1z" />
      </svg>
    </span>
  )
}

function groupBySchema(tableList) {
  const map = new Map()
  for (const table of tableList) {
    const s = table.schema || 'public'
    if (!map.has(s)) map.set(s, [])
    map.get(s).push(table)
  }
  return map
}

function safeFilePart(value) {
  return String(value || 'table').replace(/[^a-z0-9_.-]+/gi, '_')
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function connectionTypeLabel(conn) {
  if (conn.type === 'group') return 'Group'
  if (conn.type === 'mysql') return 'MySQL'
  if (conn.type === 'sqlite') return 'SQLite'
  if (conn.type === 'redshift') return 'Redshift'
  return 'Postgres'
}

function connectionMeta(conn, allConnections = []) {
  if (conn.type === 'group') {
    const count = Array.isArray(conn.connections) ? conn.connections.length : 0
    return `${count} connection${count === 1 ? '' : 's'}`
  }
  const host = conn.host || 'host unknown'
  const database = conn.database || 'database unknown'
  const groupCount = allConnections.filter(item => (
    item.type === 'group' && Array.isArray(item.connections) && item.connections.includes(conn.id)
  )).length
  const groupText = groupCount > 0 ? ` · in ${groupCount} group${groupCount === 1 ? '' : 's'}` : ''
  return `${database} @ ${host}${groupText}`
}

function getConnectionColor(conn) {
  const color = String(conn?.connectionColor || '').trim()
  return /^#[0-9a-f]{6}$/i.test(color) ? color : ''
}

function matchesConnectionSearch(conn, query, allConnections = []) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    conn.name,
    conn.database,
    conn.host,
    conn.user,
    conn.type,
    connectionTypeLabel(conn),
    connectionMeta(conn, allConnections)
  ].filter(Boolean).join(' ').toLowerCase()
  return haystack.includes(q)
}

function SavedSqlsPanel({
  savedSqls = [],
  hoveredId,
  setHoveredId,
  renamingId,
  renameValue,
  setRenameValue,
  onOpen,
  onRenameStart,
  onRenameSubmit,
  onRenameCancel,
  onDelete
}) {
  if (savedSqls.length === 0) {
    return <div style={styles.empty}>No saved SQLs for this connection.</div>
  }

  return (
    <div style={styles.list}>
      {savedSqls.map(entry => {
        const isHovered = hoveredId === entry.id
        const isRenaming = renamingId === entry.id
        const preview = String(entry.sql || '').replace(/\s+/g, ' ').trim()

        return (
          <div
            key={entry.id}
            style={styles.savedSqlRow}
            onMouseEnter={() => setHoveredId(entry.id)}
            onMouseLeave={() => setHoveredId(null)}
          >
            <div style={styles.savedSqlBody}>
              {isRenaming ? (
                <input
                  style={styles.renameInput}
                  value={renameValue}
                  onChange={e => setRenameValue(e.target.value)}
                  onBlur={() => onRenameSubmit(entry.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') onRenameSubmit(entry.id)
                    if (e.key === 'Escape') onRenameCancel()
                  }}
                  autoFocus
                  spellCheck={false}
                />
              ) : (
                <button style={styles.savedSqlMainBtn} onClick={() => onOpen(entry)} title={entry.name}>
                  <span style={styles.savedSqlName}>{entry.name}</span>
                  <span style={styles.savedSqlPreview}>{preview.slice(0, 72)}{preview.length > 72 ? '...' : ''}</span>
                </button>
              )}
            </div>
            {!isRenaming && isHovered && (
              <div style={styles.savedSqlActions}>
                <button style={styles.savedSqlActionBtn} onClick={() => onOpen(entry)}>Open</button>
                <button style={styles.savedSqlActionBtn} onClick={() => onRenameStart(entry)}>Rename</button>
                <button style={styles.savedSqlActionBtn} onClick={() => onDelete(entry.id)}>Delete</button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function CommandsPanel({ commands, hoveredId, setHoveredId, onInsert, onEdit, onDelete, onUpload, onDownload, onDownloadAll }) {
  return (
    <>
      <div style={styles.commandToolbar}>
        <button type="button" style={styles.commandToolbarBtn} onClick={onUpload}>Upload</button>
        <button
          type="button"
          style={{ ...styles.commandToolbarBtn, ...(commands.length === 0 ? styles.commandToolbarBtnDisabled : {}) }}
          onClick={onDownloadAll}
          disabled={commands.length === 0}
        >
          Download all
        </button>
      </div>
      {commands.length === 0 ? (
        <div style={styles.empty}>No commands for this connection/group. Write a prompt in chat and choose Save as Command.</div>
      ) : <div style={styles.list}>
        {commands.map(command => {
        const preview = String(command.description || command.prompt || '').replace(/\s+/g, ' ').trim()
        return (
          <div key={command.id} style={styles.savedSqlRow} onMouseEnter={() => setHoveredId(command.id)} onMouseLeave={() => setHoveredId(null)}>
            <button style={styles.savedSqlMainBtn} onClick={() => onInsert(command)} title={`Insert /${command.name}`}>
              <span style={{ ...styles.savedSqlName, color: 'var(--color-accent)' }}>/{command.name}</span>
              <span style={styles.commandPreview}>{preview.slice(0, 96)}{preview.length > 96 ? '…' : ''}</span>
            </button>
            <div style={styles.savedSqlActions}>
              <button style={styles.savedSqlActionBtn} onClick={() => onInsert(command)}>Insert</button>
              <button style={styles.savedSqlActionBtn} onClick={() => onEdit(command)}>Edit</button>
              <button style={styles.savedSqlActionBtn} onClick={() => onDownload(command)}>Download</button>
              <button style={styles.savedSqlActionBtn} onClick={() => onDelete(command)}>Delete</button>
            </div>
          </div>
        )
        })}
      </div>}
    </>
  )
}

function GroupedDatabaseTables({
  group,
  q,
  expanded,
  onToggleGroup,
  onToggleTable,
  onOpenMenu
}) {
  const groupKey = `db:${group.id}`
  const groupOpen = q ? true : !!expanded[groupKey]
  const groupTables = group.schemaTree || []
  const schemaGroups = useMemo(() => [...groupBySchema(groupTables).entries()], [groupTables])

  return (
    <div key={group.id} style={styles.tableGroup}>
      <button
        style={styles.databaseBtn}
        onClick={() => onToggleGroup(groupKey)}
        title={group.name}
      >
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d={groupOpen ? 'M3 5l4 4 4-4' : 'M5 3l4 4-4 4'} strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <span style={styles.databaseIcon}>DB</span>
        <span style={styles.tableName}>{group.name}</span>
        <span style={styles.countPill}>{groupTables.length}</span>
      </button>
      {groupOpen && (
        <div style={styles.groupTables}>
          {groupTables.length === 0 ? (
            <div style={styles.columnEmpty}>No tables or views</div>
          ) : schemaGroups.map(([schema, schemaTables]) => {
            const schemaKey = `db:${group.id}:schema:${schema}`
            const schemaOpen = q ? true : !!expanded[schemaKey]
            return (
              <div key={schemaKey} style={styles.tableGroup}>
                <button
                  style={styles.schemaBtn}
                  onClick={() => onToggleTable(schemaKey)}
                  title={schema}
                >
                  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path d={schemaOpen ? 'M3 5l4 4 4-4' : 'M5 3l4 4-4 4'} strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                  <SchemaIcon />
                  <span style={styles.tableName}>{schema}</span>
                  <span style={styles.countPill}>{schemaTables.length}</span>
                </button>
                {schemaOpen && (
                  <div style={styles.groupTables}>
                    {schemaTables.map(table => {
                      const tableKey = `db:${group.id}:schema:${schema}:table:${table.name}`
                      const tableOpen = q ? true : !!expanded[tableKey]
                      const tableWithDatabase = { ...table, databaseId: group.id, databaseName: group.name, dbType: group.dbType }
                      return (
                        <div key={tableKey} style={styles.tableGroup}>
                          <button
                            style={styles.tableBtn}
                            onClick={() => onToggleTable(tableKey)}
                            onContextMenu={(e) => onOpenMenu(e, tableWithDatabase)}
                            title={`${group.name}.${schema}.${table.name}`}
                          >
                            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
                              <path d={tableOpen ? 'M3 5l4 4 4-4' : 'M5 3l4 4-4 4'} strokeLinecap="round" strokeLinejoin="round"/>
                            </svg>
                            <ObjectTypeIcon table={tableWithDatabase} />
                            <span style={styles.tableName}>{tableWithDatabase.name}</span>
                          </button>
                          {tableOpen && (
                            <div style={styles.columns}>
                              {(table.columns || []).length === 0 ? (
                                <div style={styles.columnEmpty}>No columns</div>
                              ) : (table.columns || []).map(column => (
                                <div key={column.name} style={styles.columnRow} title={`${column.name} ${column.dataType}`}>
                                  <span style={styles.columnName}>{column.name}</span>
                                  <span style={styles.columnType}>{column.dataType}{column.nullable === false ? ' not null' : ''}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function TableExplorer({
  tables = [],
  groups = null,
  collapsed,
  onToggle,
  width = 240,
  onResizeMouseDown,
  savedSqls = [],
  commands = [],
  onInsertCommand,
  onEditCommand,
  onDeleteCommand,
  onUploadCommands,
  onDownloadCommand,
  onDownloadCommands,
  onOpenSavedSql,
  onDeleteSavedSql,
  onRenameSavedSql,
  onDisconnect,
  onSwitchConnection,
  onRefreshConnection,
  refreshingConnection = false,
  refreshDisabled = false,
  currentScopeKey,
  onImportCsv,
  dbDisabled = false
}) {
  const [expanded, setExpanded] = useState({})
  const [menu, setMenu] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [viewingTable, setViewingTable] = useState(null)
  const [sidebarView, setSidebarView] = useState('tables')
  const [renamingId, setRenamingId] = useState(null)
  const [renameValue, setRenameValue] = useState('')
  const [hoveredId, setHoveredId] = useState(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [switcherConnections, setSwitcherConnections] = useState([])
  const [switcherQuery, setSwitcherQuery] = useState('')
  const [switcherLoading, setSwitcherLoading] = useState(false)
  const [switcherError, setSwitcherError] = useState(null)
  const [switchingId, setSwitchingId] = useState(null)
  const menuRef = useRef(null)
  const isGrouped = Array.isArray(groups)
  const filteredSwitcherConnections = useMemo(
    () => switcherConnections.filter(conn => matchesConnectionSearch(conn, switcherQuery, switcherConnections)),
    [switcherConnections, switcherQuery]
  )

  useEffect(() => {
    if (!menu) return

    function closeMenu(e) {
      if (menuRef.current && menuRef.current.contains(e.target)) return
      setMenu(null)
    }

    function handleKeydown(e) {
      if (e.key === 'Escape') setMenu(null)
    }

    document.addEventListener('mousedown', closeMenu)
    document.addEventListener('scroll', closeMenu, true)
    document.addEventListener('keydown', handleKeydown)
    return () => {
      document.removeEventListener('mousedown', closeMenu)
      document.removeEventListener('scroll', closeMenu, true)
      document.removeEventListener('keydown', handleKeydown)
    }
  }, [menu])

  useEffect(() => {
    if (!switcherOpen) return undefined

    function handleKeydown(e) {
      if (e.key === 'Escape' && !switchingId) setSwitcherOpen(false)
    }

    document.addEventListener('keydown', handleKeydown)
    return () => document.removeEventListener('keydown', handleKeydown)
  }, [switcherOpen, switchingId])

  useEffect(() => {
    if (isGrouped) setSidebarView('tables')
  }, [isGrouped])

  useEffect(() => {
    if (isGrouped || tables.length === 0) return
    const schemas = [...new Set(tables.map(t => t.schema || 'public'))]
    if (schemas.length === 1) {
      setExpanded(prev => ({ ...prev, [`schema:${schemas[0]}`]: true }))
    }
  }, [tables, isGrouped])

  function toggleTable(key) {
    setExpanded(prev => ({ ...prev, [key]: !prev[key] }))
  }

  function toggleGroup(key) {
    setExpanded(prev => ({ ...prev, [key]: !prev[key] }))
  }

  async function openSwitcher() {
    setSwitcherOpen(true)
    setSwitcherError(null)
    setSwitcherQuery('')
    setSwitcherLoading(true)
    try {
      const list = await window.api.connectionsList()
      setSwitcherConnections(Array.isArray(list) ? list : [])
    } catch (err) {
      setSwitcherError(err.message || 'Could not load saved connections.')
    } finally {
      setSwitcherLoading(false)
    }
  }

  async function handleSwitch(conn) {
    const scopeKey = conn.type === 'group' ? `group:${conn.id}` : `connection:${conn.id}`
    if (scopeKey === currentScopeKey || switchingId) return
    setSwitchingId(conn.id)
    setSwitcherError(null)
    try {
      const result = await onSwitchConnection?.(conn)
      if (result?.ok === false) {
        setSwitcherError(result.error || 'Could not switch connection.')
        return
      }
      setSwitcherOpen(false)
    } catch (err) {
      setSwitcherError(err.message || 'Could not switch connection.')
    } finally {
      setSwitchingId(null)
    }
  }

  function openMenu(e, table) {
    e.preventDefault()
    setMenu({
      x: Math.min(e.clientX, window.innerWidth - 236),
      y: Math.min(e.clientY, window.innerHeight - 116),
      table,
      loading: false,
      error: null
    })
  }

  function simpleSchema(table) {
    return {
      schema: table.schema,
      name: table.name,
      type: table.type,
      columns: table.columns || []
    }
  }

  function tableFilename(table, variant) {
    const schema = safeFilePart(table.schema || 'public')
    const name = safeFilePart(table.name)
    const database = table.databaseName ? `${safeFilePart(table.databaseName)}.` : ''
    return `${database}${schema}.${name}.${variant}-schema.json`
  }

  function downloadSimpleSchema(table) {
    downloadJson(tableFilename(table, 'simple'), simpleSchema(table))
    setMenu(null)
  }

  async function downloadExtendedSchema(table) {
    setMenu(prev => prev ? { ...prev, loading: true, error: null } : prev)
    const result = await window.api.dbTableSchema({ schema: table.schema, name: table.name, databaseId: table.databaseId })
    if (!result?.ok) {
      setMenu(prev => prev ? { ...prev, loading: false, error: result?.error || 'Could not load schema.' } : prev)
      return
    }
    downloadJson(tableFilename(table, 'extended'), result.schema)
    setMenu(null)
  }

  const q = useMemo(() => searchQuery.trim().toLowerCase(), [searchQuery])
  const filteredTables = useMemo(() => {
    if (!q) return tables
    return tables.filter(table =>
      String(tableLabel(table) || '').toLowerCase().includes(q) ||
      String(table.schema || '').toLowerCase().includes(q)
    )
  }, [tables, q])
  const filteredSchemaGroups = useMemo(() => [...groupBySchema(filteredTables).entries()], [filteredTables])
  const filteredGroups = useMemo(() => {
    if (!isGrouped) return []
    return groups.map(group => {
        const groupMatches = q && (group.name || '').toLowerCase().includes(q)
        const tablesForGroup = group.schemaTree || []
        if (!q) return { ...group, schemaTree: tablesForGroup }
        const matchedTables = tablesForGroup
          .map(table => {
            const tableMatches = String(tableLabel(table) || '').toLowerCase().includes(q)
            const schemaMatches = String(table.schema || '').toLowerCase().includes(q)
            const matchedColumns = (table.columns || []).filter(column => (
              String(column.name || '').toLowerCase().includes(q) ||
              String(column.dataType || '').toLowerCase().includes(q)
            ))
            if (groupMatches || tableMatches || schemaMatches) return table
            if (matchedColumns.length > 0) return { ...table, columns: matchedColumns }
            return null
          })
          .filter(Boolean)
        return groupMatches || matchedTables.length > 0 ? { ...group, schemaTree: groupMatches ? tablesForGroup : matchedTables } : null
      }).filter(Boolean)
  }, [isGrouped, groups, q])

  function startRename(entry) {
    setRenamingId(entry.id)
    setRenameValue(entry.name || '')
  }

  function submitRename(id) {
    const nextName = renameValue.trim()
    if (nextName) onRenameSavedSql?.(id, nextName)
    setRenamingId(null)
    setRenameValue('')
  }

  function cancelRename() {
    setRenamingId(null)
    setRenameValue('')
  }

  const refreshUnavailable = refreshDisabled || dbDisabled || refreshingConnection
  const refreshTitle = refreshingConnection
    ? 'Refreshing connection'
    : refreshDisabled
      ? 'Wait for the current response to finish'
      : dbDisabled
        ? 'Reconnect before refreshing'
        : 'Refresh tables and schemas'

  return (
    <>
      <aside style={{ ...styles.sidebar, width, minWidth: width, ...(collapsed ? styles.sidebarCollapsed : {}) }}>
        {!collapsed && (
          <div
            style={styles.resizeHandle}
            onMouseDown={onResizeMouseDown}
            title="Resize sidebar"
          />
        )}
        <div style={styles.header}>
          <div style={styles.headerRow}>
            {!collapsed && (
              <div style={styles.brandRow}>
                <button
                  className="titlebar-no-drag"
                  type="button"
                  style={styles.disconnectBtn}
                  onClick={onDisconnect}
                  title="Disconnect"
                  aria-label="Disconnect"
                >
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
                  </svg>
                </button>
                <button
                  className="titlebar-no-drag"
                  type="button"
                  style={styles.switchBtn}
                  onClick={openSwitcher}
                  title="Switch connection"
                  aria-label="Switch connection"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 4h8M9 2l2 2-2 2"/>
                    <path d="M11 10H3M5 8l-2 2 2 2"/>
                  </svg>
                </button>
                <button
                  className="titlebar-no-drag"
                  type="button"
                  style={{ ...styles.refreshBtn, ...(refreshUnavailable ? styles.actionBtnDisabled : {}) }}
                  onClick={refreshUnavailable ? undefined : onRefreshConnection}
                  disabled={refreshUnavailable}
                  title={refreshTitle}
                  aria-label="Refresh tables and schemas"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11.2 5.2A4.5 4.5 0 0 0 3.4 3.8L2.2 5"/>
                    <path d="M2.2 2.2V5h2.8"/>
                    <path d="M2.8 8.8a4.5 4.5 0 0 0 7.8 1.4l1.2-1.2"/>
                    <path d="M11.8 11.8V9H9"/>
                  </svg>
                </button>
              </div>
            )}
            <button
              className="titlebar-no-drag"
              style={{ ...styles.collapseBtn, ...(collapsed ? styles.collapseBtnCollapsed : {}) }}
              onClick={onToggle}
              title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
              aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
            >
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d={collapsed ? 'M5 3l4 4-4 4' : 'M9 3L5 7l4 4'} strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          </div>
          {!collapsed && (
            <div style={styles.viewToggle}>
              <button
                style={{ ...styles.viewBtn, ...(sidebarView === 'tables' ? styles.viewBtnActive : {}) }}
                onClick={() => setSidebarView('tables')}
                title="Tables & Views"
              >
                Tables & Views
              </button>
              {!isGrouped && (
                <button
                  style={{ ...styles.viewBtn, ...(sidebarView === 'savedSqls' ? styles.viewBtnActive : {}) }}
                  onClick={() => setSidebarView('savedSqls')}
                  title="Saved SQLs"
                >
                  Saved SQLs
                </button>
              )}
              <button
                style={{ ...styles.viewBtn, ...(sidebarView === 'commands' ? styles.viewBtnActive : {}) }}
                onClick={() => setSidebarView('commands')}
                title="Commands"
              >
                Commands
              </button>
            </div>
          )}
          {collapsed && (
            <div style={styles.collapsedActionStack}>
              <button
                className="titlebar-no-drag"
                type="button"
                style={styles.disconnectBtnCollapsed}
                onClick={onDisconnect}
                title="Disconnect"
                aria-label="Disconnect"
              >
                <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
                </svg>
              </button>
              <button
                className="titlebar-no-drag"
                type="button"
                style={styles.switchBtnCollapsed}
                onClick={openSwitcher}
                title="Switch connection"
                aria-label="Switch connection"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 4h8M9 2l2 2-2 2"/>
                  <path d="M11 10H3M5 8l-2 2 2 2"/>
                </svg>
              </button>
              <button
                className="titlebar-no-drag"
                type="button"
                style={{ ...styles.refreshBtnCollapsed, ...(refreshUnavailable ? styles.actionBtnDisabled : {}) }}
                onClick={refreshUnavailable ? undefined : onRefreshConnection}
                disabled={refreshUnavailable}
                title={refreshTitle}
                aria-label="Refresh tables and schemas"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11.2 5.2A4.5 4.5 0 0 0 3.4 3.8L2.2 5"/>
                  <path d="M2.2 2.2V5h2.8"/>
                  <path d="M2.8 8.8a4.5 4.5 0 0 0 7.8 1.4l1.2-1.2"/>
                  <path d="M11.8 11.8V9H9"/>
                </svg>
              </button>
            </div>
          )}
        </div>

        {collapsed ? (
          <div style={styles.collapsedIcon} title={sidebarView === 'tables' ? 'Tables & Views' : sidebarView === 'savedSqls' ? 'Saved SQLs' : 'Commands'}>
            {sidebarView === 'commands' ? <span style={styles.commandCollapsedIcon}>/</span> : (
              <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                <ellipse cx="7" cy="3.2" rx="4.4" ry="2"/>
                <path d="M2.6 3.2v5.6c0 1.1 2 2 4.4 2s4.4-.9 4.4-2V3.2"/>
                <path d="M2.6 6c0 1.1 2 2 4.4 2s4.4-.9 4.4-2"/>
              </svg>
            )}
          </div>
        ) : (
          sidebarView === 'tables' ? (
            <>
              <div style={styles.searchRow}>
                <svg style={styles.searchIcon} width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="6" cy="6" r="4"/>
                  <path d="M10 10l2.5 2.5" strokeLinecap="round"/>
                </svg>
                <input
                  style={styles.searchInput}
                  type="text"
                  placeholder={isGrouped ? 'Search databases, tables, views...' : 'Search tables and views...'}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  aria-label="Search tables and views"
                  spellCheck={false}
                />
                {searchQuery && (
                  <button
                    type="button"
                    style={styles.searchClear}
                    onClick={() => setSearchQuery('')}
                    title="Clear search"
                    aria-label="Clear object search"
                  >
                    <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M2 2l6 6M8 2l-6 6" strokeLinecap="round"/>
                    </svg>
                  </button>
                )}
              </div>
              {isGrouped ? (
                <div style={styles.list}>
                  {groups.length === 0 && (
                    <div style={styles.empty}>No databases found.</div>
                  )}
                  {groups.length > 0 && filteredGroups.length === 0 && (
                    <div style={styles.empty}>No matches for "{searchQuery}".</div>
                  )}
                  {filteredGroups.map(group => (
                    <GroupedDatabaseTables
                      key={group.id}
                      group={group}
                      q={q}
                      expanded={expanded}
                      onToggleGroup={toggleGroup}
                      onToggleTable={toggleTable}
                      onOpenMenu={openMenu}
                    />
                  ))}
                </div>
              ) : (
              <div style={styles.list}>
                {tables.length === 0 && (
                  <div style={styles.empty}>No tables or views found.</div>
                )}
                {tables.length > 0 && filteredTables.length === 0 && (
                  <div style={styles.empty}>No tables or views match "{searchQuery}".</div>
                )}
                {filteredSchemaGroups.map(([schema, schemaTables]) => {
                  const schemaKey = `schema:${schema}`
                  const schemaOpen = q ? true : !!expanded[schemaKey]
                  return (
                    <div key={schemaKey} style={styles.tableGroup}>
                      <button
                        style={styles.schemaBtn}
                        onClick={() => toggleTable(schemaKey)}
                        title={schema}
                      >
                        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
                          <path d={schemaOpen ? 'M3 5l4 4 4-4' : 'M5 3l4 4-4 4'} strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                        <SchemaIcon />
                        <span style={styles.tableName}>{schema}</span>
                        <span style={styles.countPill}>{schemaTables.length}</span>
                      </button>
                      {schemaOpen && (
                        <div style={styles.groupTables}>
                          {schemaTables.map(table => {
                            const key = `${table.schema}.${table.name}`
                            const isOpen = !!expanded[key]
                            return (
                              <div key={key} style={styles.tableGroup}>
                                <button
                                  style={styles.tableBtn}
                                  onClick={() => toggleTable(key)}
                                  onContextMenu={(e) => openMenu(e, table)}
                                  title={table.name}
                                >
                                  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
                                    <path d={isOpen ? 'M3 5l4 4 4-4' : 'M5 3l4 4-4 4'} strokeLinecap="round" strokeLinejoin="round"/>
                                  </svg>
                                  <ObjectTypeIcon table={table} />
                                  <span style={styles.tableName}>{table.name}</span>
                                </button>
                                {isOpen && (
                                  <div style={styles.columns}>
                                    {table.columns.length === 0 ? (
                                      <div style={styles.columnEmpty}>No columns</div>
                                    ) : table.columns.map(column => (
                                      <div key={column.name} style={styles.columnRow} title={`${column.name} ${column.dataType}`}>
                                        <span style={styles.columnName}>{column.name}</span>
                                        <span style={styles.columnType}>{column.dataType}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              )}
            </>
          ) : sidebarView === 'savedSqls' ? (
            <SavedSqlsPanel
              savedSqls={savedSqls}
              hoveredId={hoveredId}
              setHoveredId={setHoveredId}
              renamingId={renamingId}
              renameValue={renameValue}
              setRenameValue={setRenameValue}
              onOpen={onOpenSavedSql}
              onRenameStart={startRename}
              onRenameSubmit={submitRename}
              onRenameCancel={cancelRename}
              onDelete={onDeleteSavedSql}
            />
          ) : (
            <CommandsPanel
              commands={commands}
              hoveredId={hoveredId}
              setHoveredId={setHoveredId}
              onInsert={onInsertCommand}
              onEdit={onEditCommand}
              onDelete={onDeleteCommand}
              onUpload={onUploadCommands}
              onDownload={onDownloadCommand}
              onDownloadAll={onDownloadCommands}
            />
          )
        )}
        {menu && !collapsed && (
          <div
            ref={menuRef}
            style={{ ...styles.contextMenu, left: menu.x, top: menu.y }}
            className="titlebar-no-drag"
          >
            <div style={styles.contextMenuTitle}>{tableLabel(menu.table)}</div>
            <button
              style={styles.contextMenuItem}
              onClick={() => { if (dbDisabled) return; setViewingTable(menu.table); setMenu(null) }}
              disabled={menu.loading || dbDisabled}
            >
              <span style={styles.contextMenuIcon}>
                <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <rect x="1.5" y="2.5" width="11" height="9" rx="1.5"/>
                  <path d="M1.5 6h11M5.5 2.5v9"/>
                </svg>
              </span>
              <span>Preview data</span>
            </button>
            <div style={styles.contextMenuDivider} />
            <button
              style={styles.contextMenuItem}
              onClick={() => downloadSimpleSchema(menu.table)}
              disabled={menu.loading}
              title="Download simple schema"
            >
              <span style={styles.contextMenuIcon}>JSON</span>
              <span>Download simple schema</span>
            </button>
            <button
              style={styles.contextMenuItem}
              onClick={() => downloadExtendedSchema(menu.table)}
              disabled={menu.loading}
              title="Download extended schema"
            >
              <span style={styles.contextMenuIcon}>JSON</span>
              <span>{menu.loading ? 'Preparing extended schema...' : 'Download extended schema'}</span>
            </button>
            {menu.error && <div style={styles.contextMenuError}>{menu.error}</div>}
          </div>
        )}
      </aside>
      {viewingTable && (
        <TableViewerModal
          table={viewingTable}
          onImportCsv={dbDisabled || viewingTable.dbType === 'd1' ? undefined : onImportCsv}
          onClose={() => setViewingTable(null)}
        />
      )}
      {switcherOpen && (
        <div style={styles.switcherBackdrop} className="titlebar-no-drag" onMouseDown={() => !switchingId && setSwitcherOpen(false)}>
          <div style={styles.switcherDialog} onMouseDown={e => e.stopPropagation()}>
            <div style={styles.switcherHeader}>
              <div>
                <div style={styles.switcherTitle}>Switch connection</div>
                <div style={styles.switcherSubtitle}>Choose another saved connection or group.</div>
              </div>
              <button
                type="button"
                style={styles.switcherCloseBtn}
                onClick={() => setSwitcherOpen(false)}
                disabled={Boolean(switchingId)}
                aria-label="Close switcher"
              >
                <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
                </svg>
              </button>
            </div>
            {switcherError && <div style={styles.switcherError}>{switcherError}</div>}
            <div style={styles.switcherSearchRow}>
              <svg style={styles.switcherSearchIcon} width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="6" cy="6" r="4"/>
                <path d="M10 10l2.5 2.5" strokeLinecap="round"/>
              </svg>
              <input
                style={styles.switcherSearchInput}
                value={switcherQuery}
                onChange={e => setSwitcherQuery(e.target.value)}
                placeholder="Search connections..."
                autoFocus
                spellCheck={false}
                aria-label="Search saved connections"
              />
              {switcherQuery && (
                <button
                  type="button"
                  style={styles.switcherSearchClear}
                  onClick={() => setSwitcherQuery('')}
                  aria-label="Clear connection search"
                >
                  <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M2 2l6 6M8 2l-6 6" strokeLinecap="round"/>
                  </svg>
                </button>
              )}
            </div>
            {switcherLoading ? (
              <div style={styles.switcherEmpty}>Loading connections...</div>
            ) : switcherConnections.length === 0 ? (
              <div style={styles.switcherEmpty}>No saved connections.</div>
            ) : filteredSwitcherConnections.length === 0 ? (
              <div style={styles.switcherEmpty}>No matches for "{switcherQuery}".</div>
            ) : (
              <div style={styles.switcherList}>
                {filteredSwitcherConnections.map(conn => {
                  const scopeKey = conn.type === 'group' ? `group:${conn.id}` : `connection:${conn.id}`
                  const active = scopeKey === currentScopeKey
                  const switching = switchingId === conn.id
                  return (
                    <button
                      key={conn.id}
                      type="button"
                      style={{ ...styles.switcherItem, ...(active ? styles.switcherItemActive : {}) }}
                      onClick={() => handleSwitch(conn)}
                      disabled={active || Boolean(switchingId)}
                    >
                      <span style={{
                        ...(conn.type === 'group' ? styles.switcherIconGroup : styles.switcherIcon),
                        ...(conn.type !== 'group' && getConnectionColor(conn)
                          ? {
                              color: getConnectionColor(conn),
                              background: `${getConnectionColor(conn)}14`,
                              borderColor: `${getConnectionColor(conn)}55`
                            }
                          : {})
                      }}>
                        {conn.type === 'group' ? (
                          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <ellipse cx="7" cy="3.5" rx="4.4" ry="1.8"/>
                            <path d="M2.6 3.5v4.8c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8V3.5"/>
                            <path d="M2.6 5.9c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8"/>
                          </svg>
                        ) : (
                          <span>DB</span>
                        )}
                      </span>
                      <span style={styles.switcherItemBody}>
                        <span style={styles.switcherItemTop}>
                          <span style={styles.switcherItemName}>{conn.name || conn.database || 'Untitled connection'}</span>
                          <span style={styles.switcherType}>{connectionTypeLabel(conn)}</span>
                        </span>
                        <span style={styles.switcherItemMeta}>{connectionMeta(conn, switcherConnections)}</span>
                      </span>
                      <span style={styles.switcherItemState}>
                        {active ? 'Current' : switching ? 'Switching...' : 'Switch'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}

const styles = {
  sidebar: {
    width: 240,
    minWidth: 240,
    background: 'var(--color-background-secondary)',
    borderRight: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    position: 'relative',
    transition: 'width 0.16s ease, min-width 0.16s ease'
  },
  resizeHandle: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 6,
    cursor: 'col-resize',
    zIndex: 4
  },
  sidebarCollapsed: {
    width: 44,
    minWidth: 44
  },
  header: {
    padding: '0 10px 10px',
    borderBottom: '0.5px solid var(--color-border-tertiary)'
  },
  headerRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8
  },
  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    flex: 1
  },
  viewToggle: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    marginTop: 10,
    padding: 2,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    minWidth: 0,
    width: '100%'
  },
  viewBtn: {
    flex: 1,
    minWidth: 0,
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    padding: '3px 7px',
    fontSize: 10,
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  viewBtnActive: {
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)'
  },
  collapseBtn: {
    width: 24,
    height: 24,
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
  collapseBtnCollapsed: {
    margin: '0 auto'
  },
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
  actionBtnDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed'
  },
  collapsedActionStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    alignItems: 'center',
    marginTop: 10
  },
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
  switcherBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 120,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    padding: '70px 0 0 58px',
    background: 'rgba(15, 23, 42, 0.22)',
    backdropFilter: 'blur(3px)'
  },
  switcherDialog: {
    width: 390,
    maxWidth: 'calc(100vw - 80px)',
    maxHeight: 'min(560px, calc(100vh - 94px))',
    display: 'flex',
    flexDirection: 'column',
    border: '1px solid var(--color-glass-border)',
    borderRadius: 'var(--border-radius-lg)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    boxShadow: 'var(--shadow-float)',
    overflow: 'hidden'
  },
  switcherHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    padding: '14px 14px 12px',
    borderBottom: '0.5px solid var(--color-border-tertiary)'
  },
  switcherTitle: {
    fontSize: 14,
    fontWeight: 700,
    color: 'var(--color-text-primary)'
  },
  switcherSubtitle: {
    marginTop: 3,
    fontSize: 12,
    color: 'var(--color-text-tertiary)'
  },
  switcherCloseBtn: {
    width: 24,
    height: 24,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontSize: 17,
    lineHeight: '20px',
    fontFamily: 'inherit'
  },
  switcherError: {
    margin: '10px 12px 0',
    padding: '8px 10px',
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-error-bg)',
    color: 'var(--color-error-text)',
    fontSize: 12,
    lineHeight: 1.4
  },
  switcherSearchRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    margin: '10px 12px 2px',
    padding: '6px 8px',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)'
  },
  switcherSearchIcon: {
    flexShrink: 0,
    color: 'var(--color-text-tertiary)'
  },
  switcherSearchInput: {
    minWidth: 0,
    flex: 1,
    border: 'none',
    outline: 'none',
    background: 'transparent',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontFamily: 'inherit'
  },
  switcherSearchClear: {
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
  switcherEmpty: {
    padding: 18,
    color: 'var(--color-text-tertiary)',
    fontSize: 12
  },
  switcherList: {
    overflowY: 'auto',
    padding: 8,
    display: 'flex',
    flexDirection: 'column',
    gap: 6
  },
  switcherItem: {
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
  switcherItemActive: {
    background: 'var(--color-accent-light)',
    borderColor: 'var(--color-accent-border)'
  },
  switcherIcon: {
    width: 27,
    height: 27,
    borderRadius: 'var(--border-radius-sm)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    background: 'var(--color-background-primary)',
    color: 'var(--color-accent)',
    border: '0.5px solid var(--color-border-tertiary)',
    fontSize: 9,
    fontWeight: 800
  },
  switcherIconGroup: {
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
  switcherItemBody: {
    minWidth: 0,
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 3
  },
  switcherItemTop: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0
  },
  switcherItemName: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 12,
    fontWeight: 700,
    color: 'var(--color-text-primary)'
  },
  switcherType: {
    flexShrink: 0,
    padding: '1px 6px',
    borderRadius: 999,
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-tertiary)',
    fontSize: 9,
    fontWeight: 700
  },
  switcherItemMeta: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 11,
    color: 'var(--color-text-secondary)'
  },
  switcherItemState: {
    flexShrink: 0,
    fontSize: 10,
    fontWeight: 700,
    color: 'var(--color-accent)'
  },
  collapsedIcon: {
    margin: '12px auto',
    width: 28,
    height: 28,
    borderRadius: 'var(--border-radius-md)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  searchRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    margin: '8px 6px 4px',
    padding: '4px 7px',
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)'
  },
  searchIcon: {
    color: 'var(--color-text-tertiary)',
    flexShrink: 0
  },
  searchInput: {
    flex: 1,
    border: 'none',
    outline: 'none',
    background: 'transparent',
    fontSize: 11,
    color: 'var(--color-text-primary)',
    fontFamily: 'inherit',
    minWidth: 0
  },
  searchClear: {
    border: 'none',
    background: 'transparent',
    padding: 0,
    cursor: 'pointer',
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0
  },
  list: { flex: 1, overflowY: 'auto', padding: '8px 6px' },
  empty: { fontSize: 12, color: 'var(--color-text-tertiary)', padding: '10px 8px', lineHeight: 1.5 },
  tableGroup: { marginBottom: 2 },
  tableBtn: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-primary)',
    borderRadius: 'var(--border-radius-md)',
    padding: '6px 7px',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  databaseBtn: {
    width: '100%',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    borderRadius: 'var(--border-radius-md)',
    padding: '7px 8px',
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  databaseIcon: {
    width: 22,
    height: 16,
    borderRadius: 5,
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)',
    color: 'var(--color-accent)',
    fontSize: 8,
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  schemaBtn: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-primary)',
    borderRadius: 'var(--border-radius-md)',
    padding: '6px 7px',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  schemaIcon: {
    width: 18,
    height: 18,
    color: '#b3adb8',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  groupTables: {
    marginLeft: 8,
    paddingLeft: 6,
    borderLeft: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    flexDirection: 'column',
    gap: 2
  },
  countPill: {
    fontSize: 9,
    color: 'var(--color-text-tertiary)',
    background: 'var(--color-background-secondary)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 999,
    padding: '1px 6px',
    flexShrink: 0
  },
  objectIcon: {
    width: 18,
    height: 18,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  objectIconTable: {
    color: '#ca8a04'
  },
  objectIconView: {
    color: '#2563eb'
  },
  objectIconMaterializedView: {
    color: '#4f46e5'
  },
  tableName: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  savedSqlRow: {
    position: 'relative',
    borderRadius: 'var(--border-radius-md)',
    padding: 4,
    marginBottom: 4,
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-tertiary)'
  },
  savedSqlBody: { minWidth: 0 },
  savedSqlMainBtn: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-primary)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 3,
    padding: '5px 6px',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'inherit'
  },
  savedSqlName: {
    fontSize: 12,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  savedSqlPreview: {
    fontSize: 10,
    lineHeight: 1.45,
    color: 'var(--color-text-tertiary)',
    fontFamily: 'monospace',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  commandPreview: { fontSize: 10, lineHeight: 1.45, color: 'var(--color-text-tertiary)', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  commandCollapsedIcon: { color: 'var(--color-accent)', fontSize: 18, fontWeight: 700 },
  commandToolbar: { display: 'flex', gap: 6, padding: '8px 8px 4px' },
  commandToolbarBtn: { flex: 1, border: '0.5px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-sm)', background: 'var(--color-background-primary)', color: 'var(--color-accent)', cursor: 'pointer', fontSize: 10, fontWeight: 600, fontFamily: 'inherit', padding: '5px 7px' },
  commandToolbarBtnDisabled: { opacity: 0.5, cursor: 'default' },
  savedSqlActions: {
    display: 'flex',
    gap: 4,
    padding: '2px 5px 4px',
    justifyContent: 'flex-end'
  },
  savedSqlActionBtn: {
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-accent)',
    cursor: 'pointer',
    fontSize: 10,
    fontFamily: 'inherit',
    padding: '2px 6px'
  },
  renameInput: {
    width: '100%',
    boxSizing: 'border-box',
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    outline: 'none',
    fontSize: 12,
    fontFamily: 'inherit',
    padding: '6px 7px'
  },
  columns: {
    margin: '1px 0 5px 32px',
    borderLeft: '0.5px solid var(--color-border-tertiary)'
  },
  columnRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 6px 4px 9px',
    minWidth: 0
  },
  columnName: {
    minWidth: 0,
    flex: 1,
    fontSize: 11,
    color: 'var(--color-text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  columnType: {
    fontSize: 10,
    color: 'var(--color-text-tertiary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: 82
  },
  columnEmpty: {
    padding: '5px 9px',
    fontSize: 11,
    color: 'var(--color-text-tertiary)'
  },
  contextMenu: {
    position: 'fixed',
    zIndex: 1000,
    width: 228,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    padding: 6
  },
  contextMenuTitle: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    padding: '5px 7px 7px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    marginBottom: 4
  },
  contextMenuItem: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    borderRadius: 'var(--border-radius-sm)',
    padding: '7px 8px',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    cursor: 'pointer',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  contextMenuIcon: {
    width: 28,
    color: 'var(--color-accent)',
    fontSize: 9,
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0
  },
  contextMenuDivider: {
    height: '0.5px',
    background: 'var(--color-border-tertiary)',
    margin: '4px 0'
  },
  contextMenuError: {
    margin: '5px 7px 3px',
    fontSize: 10,
    lineHeight: 1.45,
    color: '#991b1b'
  }
}
