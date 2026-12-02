import { useState, useRef, useEffect } from 'react'
import SqlEditor from './SqlEditor'

function stripSqlComments(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim()
}

function getDestructiveSqlWarning(sql) {
  const stripped = stripSqlComments(sql)
  const firstVerb = (stripped.split(/\s+/)[0] || '').toUpperCase()
  const destructiveVerbs = new Set(['DELETE', 'DROP', 'TRUNCATE', 'ALTER'])

  if (destructiveVerbs.has(firstVerb)) {
    return `This query starts with ${firstVerb}. Are you sure you want to run it? This action may be irreversible.`
  }

  if (firstVerb === 'UPDATE' && !/\bWHERE\b/i.test(stripped)) {
    return 'This UPDATE query has no WHERE clause. Are you sure you want to run it? This action may affect every matching row.'
  }

  return null
}

function isQueryCancelError(message = '') {
  return /cancel(l)?ing statement due to user request|query canceled|cancelled|canceled/i.test(message)
}

function formatElapsed(seconds) {
  const safeSeconds = Math.max(0, seconds)
  const minutes = Math.floor(safeSeconds / 60)
  const remainingSeconds = safeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`
}

export default function SqlPane({
  sql,
  onSqlChange,
  savedSqlId,
  savedSqlName,
  isDirty = false,
  onSaveSqlFromPane,
  onOverwriteSave,
  dbDisabled = false,
  tables = [],
  dbType = 'postgres',
  groupDatabases = [],
  selectedDatabaseId = '',
  onSelectedDatabaseChange,
  executionState = {},
  onExecutionStateChange,
  anotherQueryRunning = false
}) {
  const {
    results = null,
    error = null,
    executionError = null,
    isRunning = false,
    queryStartedAt = null
  } = executionState
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [editorHeight, setEditorHeight] = useState(220)
  const [copyState, setCopyState] = useState('idle')
  const isDraggingRef = useRef(false)
  const paneRef = useRef(null)
  const copyTimer = useRef(null)
  const hasGroupDatabaseSelector = Array.isArray(groupDatabases) && groupDatabases.length > 0

  useEffect(() => {
    function onMouseMove(e) {
      if (!isDraggingRef.current || !paneRef.current) return
      const rect = paneRef.current.getBoundingClientRect()
      const offsetY = e.clientY - rect.top - 38
      setEditorHeight(Math.max(80, Math.min(rect.height - 38 - 5 - 80, offsetY)))
    }
    function onMouseUp() {
      if (isDraggingRef.current) {
        isDraggingRef.current = false
        document.body.style.cursor = ''
      }
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  useEffect(() => {
    if (!isRunning || !queryStartedAt) return undefined

    const updateElapsed = () => {
      setElapsedSeconds(Math.floor((Date.now() - queryStartedAt) / 1000))
    }

    updateElapsed()
    const interval = window.setInterval(updateElapsed, 1000)
    return () => window.clearInterval(interval)
  }, [isRunning, queryStartedAt])

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    }
  }, [])

  async function handleRun() {
    const trimmed = sql.trim()
    const selectedGroupDatabaseId = selectedDatabaseId || groupDatabases[0]?.id || ''
    if (!trimmed || isRunning || anotherQueryRunning || dbDisabled || (hasGroupDatabaseSelector && !selectedGroupDatabaseId)) return
    const warning = getDestructiveSqlWarning(trimmed)
    if (warning && !window.confirm(warning)) return
    const startedAt = Date.now()
    const runId = `manual-sql-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const databaseName = groupDatabases.find(database => database.id === selectedGroupDatabaseId)?.name || null
    onExecutionStateChange?.({
      results: null,
      error: null,
      executionError: null,
      isRunning: true,
      queryStartedAt: startedAt,
      runId,
      databaseId: selectedGroupDatabaseId || null,
      databaseName
    })
    setElapsedSeconds(0)
    try {
      const request = hasGroupDatabaseSelector
        ? { sql: trimmed, databaseId: selectedGroupDatabaseId }
        : trimmed
      const result = await window.api.dbQuery(request)
      if (result.ok) {
        onExecutionStateChange?.(current => current.runId === runId ? { results: result } : {})
      } else {
        const cancelled = isQueryCancelError(result.error)
        const message = cancelled ? 'Query stopped.' : result.error
        onExecutionStateChange?.(current => current.runId === runId
          ? { error: message, executionError: cancelled ? null : result.dbError || { message } }
          : {})
      }
    } catch (err) {
      const cancelled = isQueryCancelError(err.message)
      const message = cancelled ? 'Query stopped.' : err.message
      onExecutionStateChange?.(current => current.runId === runId
        ? { error: message, executionError: cancelled ? null : { message } }
        : {})
    } finally {
      onExecutionStateChange?.(current => current.runId === runId
        ? { isRunning: false, queryStartedAt: null, runId: null }
        : {})
    }
  }

  async function handleStop() {
    if (!isRunning) return
    await window.api.dbQueryStop()
  }

  function toCsv(columns, rows) {
    const escape = value => {
      const stringValue = value === null || value === undefined ? '' : String(value)
      return /[",\n\r]/.test(stringValue) ? `"${stringValue.replace(/"/g, '""')}"` : stringValue
    }
    const header = columns.map(escape).join(',')
    const body = rows.map(row => row.map(escape).join(',')).join('\n')
    return `${header}\n${body}`
  }

  function toJson(columns, rows) {
    return JSON.stringify(
      rows.map(row => Object.fromEntries(columns.map((column, i) => [column, row[i]]))),
      null,
      2
    )
  }

  function toTsv(columns, rows) {
    const escape = value => {
      const stringValue = value === null || value === undefined ? '' : String(value)
      return /[\t\n\r"]/.test(stringValue) ? `"${stringValue.replace(/"/g, '""')}"` : stringValue
    }
    const header = columns.map(escape).join('\t')
    const body = rows.map(row => row.map(escape).join('\t')).join('\n')
    return `${header}\n${body}`
  }

  async function copyText(content) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content)
      return
    }

    const textarea = document.createElement('textarea')
    textarea.value = content
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }

  async function copyResultsForSpreadsheet() {
    if (!results) return

    try {
      await copyText(toTsv(results.columns, results.rows))
      setCopyState('copied')
    } catch (err) {
      console.error('Failed to copy query results', err)
      setCopyState('failed')
    }

    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopyState('idle'), 1400)
  }

  function download(content, filename, mime) {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  function handleSqlEditorChange(nextSql) {
    if (executionError) onExecutionStateChange?.({ executionError: null })
    onSqlChange(nextSql)
  }

  const runDisabled = !sql.trim()
    || dbDisabled
    || anotherQueryRunning
    || (hasGroupDatabaseSelector && !selectedDatabaseId && !groupDatabases[0]?.id)

  return (
    <div ref={paneRef} style={styles.pane}>
      <div style={styles.topbar}>
        <span style={styles.label}>SQL</span>
        {hasGroupDatabaseSelector && (
          <label style={styles.databaseSelectWrap}>
            <span style={styles.databaseSelectLabel}>Database</span>
            <select
              style={styles.databaseSelect}
              value={selectedDatabaseId || groupDatabases[0]?.id || ''}
              onChange={event => onSelectedDatabaseChange?.(event.target.value)}
              disabled={isRunning}
              title="Choose database for this SQL query"
            >
              {groupDatabases.map(database => (
                <option key={database.id} value={database.id}>
                  {database.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {savedSqlName && <span style={styles.savedName} title={savedSqlName}>{savedSqlName}</span>}
        <span style={styles.hint}>⌘↵ to run</span>
        <div style={styles.topbarActions}>
          {!savedSqlId && onSaveSqlFromPane && (
            <button
              style={{ ...styles.saveBtn, ...(!sql.trim() ? styles.saveBtnDisabled : {}) }}
              onClick={() => onSaveSqlFromPane(sql)}
              disabled={!sql.trim()}
            >
              Save
            </button>
          )}
          {savedSqlId && isDirty && (
            <button style={styles.saveBtn} onClick={onOverwriteSave}>
              Save changes
            </button>
          )}
          {savedSqlId && !isDirty && (
            <span style={styles.savedLabel}>Saved</span>
          )}
          {isRunning ? (
            <>
              <span style={styles.runningTimer}>Running {formatElapsed(elapsedSeconds)}</span>
              <button
                style={styles.stopBtn}
                onClick={handleStop}
                title="Stop query"
                aria-label="Stop running SQL query"
              >
                Stop
              </button>
            </>
          ) : (
            <button
              style={{ ...styles.runBtn, ...(runDisabled ? styles.runBtnDisabled : {}) }}
              onClick={handleRun}
              disabled={runDisabled}
              title={anotherQueryRunning ? 'Another manual SQL query is already running' : undefined}
            >
              Run
            </button>
          )}
        </div>
      </div>

      <div style={{ ...styles.editorWrap, height: editorHeight }}>
        <SqlEditor
          value={sql}
          onChange={handleSqlEditorChange}
          onRun={handleRun}
          executionError={executionError}
          placeholder="SELECT * FROM your_table LIMIT 100;"
          tables={tables}
          dbType={dbType}
        />
      </div>

      <div
        style={styles.hDrag}
        onMouseDown={() => { isDraggingRef.current = true; document.body.style.cursor = 'row-resize' }}
      >
        <div style={styles.hDragDots}>
          {[0,1,2,3,4].map(i => <div key={i} style={styles.dot} />)}
        </div>
      </div>

      <div style={styles.results}>
        {error && (
          <div style={styles.errorWrap}>
            <span style={styles.errorLabel}>Error</span>
            <span style={styles.errorText}>{error}</span>
          </div>
        )}
        {!error && !results && (
          <div style={styles.empty}>Run a query to see results</div>
        )}
        {results && (
          <>
            <div style={styles.resultsBar}>
              <span style={styles.resultsOk}>
                {results.rowCount} row{results.rowCount !== 1 ? 's' : ''}
                {executionState.databaseName ? ` · ${executionState.databaseName}` : ''}
              </span>
              <div style={styles.exportBtns}>
                <button
                  style={styles.exportBtn}
                  onClick={() => download(toCsv(results.columns, results.rows), 'query-export.csv', 'text/csv;charset=utf-8')}
                  title="Download CSV"
                  aria-label="Download query results as CSV"
                >
                  CSV
                </button>
                <button
                  style={styles.exportBtn}
                  onClick={() => download(toJson(results.columns, results.rows), 'query-export.json', 'application/json;charset=utf-8')}
                  title="Download JSON"
                  aria-label="Download query results as JSON"
                >
                  JSON
                </button>
                <button
                  style={styles.exportBtn}
                  onClick={copyResultsForSpreadsheet}
                  title="Copy results for spreadsheet paste"
                  aria-label="Copy query results for spreadsheet paste"
                >
                  {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Failed' : 'Copy'}
                </button>
              </div>
            </div>
            <div style={styles.tableScroll}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={{ ...styles.th, ...styles.rowNumberTh }}>#</th>
                    {results.columns.map(col => (
                      <th key={col} style={styles.th}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.rows.map((row, i) => (
                    <tr key={i} style={styles.tr}>
                      <td style={{ ...styles.td, ...styles.rowNumberTd }}>{i + 1}</td>
                      {row.map((val, j) => (
                        <td key={j} style={styles.td}>
                          {val === null
                            ? <span style={styles.nullVal}>null</span>
                            : String(val)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const styles = {
  pane: {
    display: 'flex', flexDirection: 'column',
    background: 'var(--color-background-primary)', overflow: 'hidden', minWidth: 0, flex: 1
  },
  topbar: {
    height: 38, minHeight: 38,
    display: 'flex', alignItems: 'center', padding: '0 12px', gap: 8,
    borderBottom: '0.5px solid var(--color-border-tertiary)', flexShrink: 0
  },
  label: { fontSize: 11, fontWeight: 600, color: 'var(--color-accent)', fontFamily: 'monospace', letterSpacing: '.05em' },
  savedName: {
    maxWidth: 180,
    fontSize: 11,
    color: 'var(--color-text-secondary)',
    fontFamily: 'monospace',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  hint: { fontSize: 10, color: 'var(--color-text-tertiary)', fontFamily: 'monospace' },
  databaseSelectWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    minWidth: 0
  },
  databaseSelectLabel: {
    fontSize: 10,
    color: 'var(--color-text-tertiary)',
    fontFamily: 'monospace'
  },
  databaseSelect: {
    maxWidth: 180,
    height: 24,
    padding: '2px 24px 2px 8px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 5,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    fontSize: 11,
    fontFamily: 'inherit',
    outline: 'none'
  },
  topbarActions: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 },
  saveBtn: {
    padding: '4px 10px',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-accent)',
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 5,
    fontSize: 11,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  saveBtnDisabled: {
    color: 'var(--color-text-tertiary)',
    borderColor: 'var(--color-border-secondary)',
    cursor: 'default'
  },
  savedLabel: {
    fontSize: 10,
    color: 'var(--color-text-tertiary)',
    fontFamily: 'monospace'
  },
  runningTimer: {
    fontSize: 10,
    color: 'var(--color-text-secondary)',
    fontFamily: 'monospace',
    whiteSpace: 'nowrap'
  },
  runBtn: {
    padding: '4px 12px',
    background: '#2563eb', color: 'white', border: 'none',
    borderRadius: 5, fontSize: 11, fontWeight: 500, cursor: 'pointer'
  },
  stopBtn: {
    padding: '4px 12px',
    background: 'var(--color-text-tertiary)', color: 'white', border: 'none',
    borderRadius: 5, fontSize: 11, fontWeight: 500, cursor: 'pointer'
  },
  runBtnDisabled: { background: 'var(--color-background-secondary)', color: 'var(--color-text-tertiary)', cursor: 'default' },
  editorWrap: { flexShrink: 0, overflow: 'hidden', display: 'flex' },
  hDrag: {
    height: 5, flexShrink: 0,
    background: 'var(--color-background-secondary)',
    borderTop: '0.5px solid var(--color-border-tertiary)', borderBottom: '0.5px solid var(--color-border-tertiary)',
    cursor: 'row-resize',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3,
    userSelect: 'none'
  },
  hDragDots: { display: 'flex', gap: 3 },
  dot: { width: 3, height: 3, borderRadius: '50%', background: 'var(--color-border-secondary)' },
  results: {
    flex: 1, display: 'flex', flexDirection: 'column',
    background: 'var(--color-background-primary)', overflow: 'hidden', minHeight: 0
  },
  empty: {
    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 11, color: 'var(--color-text-tertiary)', fontFamily: 'monospace'
  },
  errorWrap: {
    padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4
  },
  errorLabel: { fontSize: 10, fontWeight: 600, color: '#dc2626', fontFamily: 'monospace', letterSpacing: '.05em' },
  errorText: { fontSize: 11, color: 'var(--color-text-primary)', fontFamily: 'monospace', lineHeight: 1.6 },
  resultsBar: {
    padding: '5px 12px', borderBottom: '0.5px solid var(--color-border-tertiary)', flexShrink: 0,
    display: 'flex', alignItems: 'center'
  },
  resultsOk: { fontSize: 10, color: '#16a34a', fontFamily: 'monospace' },
  exportBtns: { marginLeft: 'auto', display: 'flex', gap: 5 },
  exportBtn: {
    fontSize: 10, fontWeight: 600, padding: '2px 7px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
    letterSpacing: '0.03em'
  },
  tableScroll: { flex: 1, overflowX: 'auto', overflowY: 'auto', paddingBottom: 16, boxSizing: 'border-box' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: 'monospace' },
  th: {
    padding: '5px 12px', textAlign: 'left',
    color: 'var(--color-text-secondary)', fontWeight: 500,
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    whiteSpace: 'nowrap', position: 'sticky', top: 0, background: 'var(--color-background-secondary)', zIndex: 1
  },
  rowNumberTh: {
    left: 0,
    minWidth: 44,
    width: 44,
    textAlign: 'right',
    color: 'var(--color-text-tertiary)',
    borderRight: '0.5px solid var(--color-border-tertiary)',
    zIndex: 2
  },
  tr: {},
  td: {
    padding: '5px 12px', color: 'var(--color-text-primary)',
    borderBottom: '0.5px solid var(--color-border-tertiary)', whiteSpace: 'nowrap'
  },
  rowNumberTd: {
    position: 'sticky',
    left: 0,
    minWidth: 44,
    width: 44,
    textAlign: 'right',
    color: 'var(--color-text-tertiary)',
    background: 'var(--color-background-primary)',
    borderRight: '0.5px solid var(--color-border-tertiary)'
  },
  nullVal: { color: 'var(--color-text-tertiary)', fontStyle: 'italic' }
}
