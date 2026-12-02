import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const ROW_LIMIT = 1000

function tableLabel(table) {
  const objectName = table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name
  return table.databaseName ? `${table.databaseName}.${objectName}` : objectName
}

function objectTypeLabel(table) {
  if (table?.type === 'materialized_view') return 'Materialized View'
  if (table?.type === 'view') return 'View'
  return 'Table'
}

function quoteIdent(value) {
  return `"${String(value || '').replace(/"/g, '""')}"`
}

function formatCellValue(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

function getSchemaColumn(table, columnName) {
  return (table.columns || []).find(col => col.name === columnName) || null
}

function getColumnTypeFamily(dataType) {
  const type = String(dataType || '').toLowerCase()
  if (!type) return 'unknown'
  if (type === 'boolean') return 'boolean'
  if (
    type.includes('timestamp')
    || type === 'date'
    || type === 'time'
    || type.includes('interval')
  ) return 'date'
  if (
    type.includes('int')
    || type.includes('numeric')
    || type.includes('decimal')
    || type.includes('double')
    || type.includes('real')
    || type.includes('float')
    || type === 'money'
    || type === 'oid'
  ) return 'number'
  return 'text'
}

function getSortLabels(family) {
  switch (family) {
    case 'number':
      return { asc: 'Low to high', desc: 'High to low' }
    case 'date':
      return { asc: 'Oldest to newest', desc: 'Newest to oldest' }
    case 'boolean':
      return { asc: 'False to true', desc: 'True to false' }
    default:
      return { asc: 'A to Z', desc: 'Z to A' }
  }
}

function compareCells(a, b, family, direction) {
  const dir = direction === 'asc' ? 1 : -1
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1

  if (family === 'date') {
    const aTime = a instanceof Date ? a.getTime() : Date.parse(String(a))
    const bTime = b instanceof Date ? b.getTime() : Date.parse(String(b))
    if (!Number.isNaN(aTime) && !Number.isNaN(bTime)) {
      return (aTime - bTime) * dir
    }
  }

  if (family === 'number') {
    const aNum = typeof a === 'number' ? a : Number(a)
    const bNum = typeof b === 'number' ? b : Number(b)
    if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
      return (aNum - bNum) * dir
    }
  }

  if (family === 'boolean') {
    const aBool = a === true || a === 'true' || a === 't' || a === 1 || a === '1'
    const bBool = b === true || b === 'true' || b === 't' || b === 1 || b === '1'
    return ((aBool ? 1 : 0) - (bBool ? 1 : 0)) * dir
  }

  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) * dir
}

function cellMatchesFilter(value, filterText) {
  if (!filterText) return true
  const haystack = formatCellValue(value)
  if (haystack === null) return false
  return haystack.toLowerCase().includes(filterText.toLowerCase())
}

function buildFooterLabel({ loadedCount, displayCount, sort, columns, atLimit, refreshing, activeFilterCount }) {
  const parts = []

  if (displayCount !== loadedCount) {
    parts.push(`${displayCount} of ${loadedCount} loaded row${loadedCount === 1 ? '' : 's'}`)
  } else if (atLimit) {
    parts.push(`Showing first ${loadedCount} rows`)
  } else {
    parts.push(`${loadedCount} row${loadedCount === 1 ? '' : 's'}`)
  }

  if (activeFilterCount > 0) {
    parts.push(`${activeFilterCount} filter${activeFilterCount === 1 ? '' : 's'} active`)
  }

  if (sort) {
    const col = columns[sort.columnIndex]
    const arrow = sort.direction === 'asc' ? '↑' : '↓'
    parts.push(`sorted by ${col} ${arrow}`)
  }

  if (refreshing) {
    parts.push('Refreshing...')
  }

  return parts.join(' · ')
}

function ColumnHeaderMenu({
  columnName,
  columnIndex,
  dataType,
  sort,
  filterValue,
  onSort,
  onFilterChange,
  onClearFilter,
  onClearSort,
  onClose
}) {
  const family = getColumnTypeFamily(dataType)
  const labels = getSortLabels(family)
  const isSortedAsc = sort?.columnIndex === columnIndex && sort.direction === 'asc'
  const isSortedDesc = sort?.columnIndex === columnIndex && sort.direction === 'desc'

  return (
    <div style={styles.columnMenu} className="titlebar-no-drag" onClick={e => e.stopPropagation()}>
      <div style={styles.columnMenuTitle}>{columnName}</div>
      {dataType && (
        <div style={styles.columnMenuMeta}>{dataType}</div>
      )}
      <div style={styles.columnMenuSectionLabel}>Sort</div>
      <button
        type="button"
        style={{ ...styles.columnMenuItem, ...(isSortedAsc ? styles.columnMenuItemActive : {}) }}
        onClick={() => onSort(columnIndex, 'asc')}
      >
        {labels.asc}
      </button>
      <button
        type="button"
        style={{ ...styles.columnMenuItem, ...(isSortedDesc ? styles.columnMenuItemActive : {}) }}
        onClick={() => onSort(columnIndex, 'desc')}
      >
        {labels.desc}
      </button>
      {sort?.columnIndex === columnIndex && (
        <button type="button" style={styles.columnMenuLink} onClick={onClearSort}>
          Clear sort
        </button>
      )}
      <div style={styles.columnMenuDivider} />
      <div style={styles.columnMenuSectionLabel}>Filter</div>
      <input
        style={styles.columnMenuInput}
        type="text"
        value={filterValue}
        placeholder="Contains..."
        onChange={e => onFilterChange(columnIndex, e.target.value)}
        spellCheck={false}
        autoFocus
      />
      {filterValue && (
        <button type="button" style={styles.columnMenuLink} onClick={() => onClearFilter(columnIndex)}>
          Clear filter
        </button>
      )}
      <div style={styles.columnMenuDivider} />
      <button type="button" style={styles.columnMenuItem} onClick={onClose}>
        Close
      </button>
    </div>
  )
}

export default function TableViewerModal({ table, onClose, onImportCsv }) {
  const [state, setState] = useState({
    loading: true,
    refreshing: false,
    error: null,
    columns: [],
    rows: []
  })
  const [sort, setSort] = useState(null)
  const [filters, setFilters] = useState({})
  const [columnMenu, setColumnMenu] = useState(null)
  const menuRef = useRef(null)
  const backdropRef = useRef(null)
  const loadRequestRef = useRef(0)

  const loadRows = useCallback(async ({ isRefresh = false } = {}) => {
    const requestId = ++loadRequestRef.current

    setState(prev => ({
      ...prev,
      loading: !isRefresh,
      refreshing: isRefresh,
      error: isRefresh ? prev.error : null,
      ...(isRefresh ? {} : { columns: [], rows: [] })
    }))

    const schema = table.schema || 'public'
    const sql = `SELECT * FROM ${quoteIdent(schema)}.${quoteIdent(table.name)} LIMIT ${ROW_LIMIT}`

    try {
      const result = await window.api.dbQuery(table.databaseId ? { sql, databaseId: table.databaseId } : sql)
      if (requestId !== loadRequestRef.current) return
      if (result?.ok) {
        setState({
          loading: false,
          refreshing: false,
          error: null,
          columns: result.columns || [],
          rows: result.rows || []
        })
      } else {
        setState(prev => ({
          loading: false,
          refreshing: false,
          error: result?.error || 'Could not load preview data.',
          columns: isRefresh ? prev.columns : [],
          rows: isRefresh ? prev.rows : []
        }))
      }
    } catch (err) {
      if (requestId !== loadRequestRef.current) return
      setState(prev => ({
        loading: false,
        refreshing: false,
        error: err.message || 'Could not load preview data.',
        columns: isRefresh ? prev.columns : [],
        rows: isRefresh ? prev.rows : []
      }))
    }
  }, [table])

  useEffect(() => {
    setSort(null)
    setFilters({})
    setColumnMenu(null)
    loadRows()
  }, [table, loadRows])

  useEffect(() => {
    if (!columnMenu) return

    function handleScroll() {
      setColumnMenu(null)
    }

    document.addEventListener('scroll', handleScroll, true)
    return () => document.removeEventListener('scroll', handleScroll, true)
  }, [columnMenu])

  useEffect(() => {
    function handleKeydown(e) {
      if (e.key !== 'Escape') return
      if (columnMenu) {
        setColumnMenu(null)
        return
      }
      onClose()
    }

    document.addEventListener('keydown', handleKeydown)
    return () => document.removeEventListener('keydown', handleKeydown)
  }, [onClose, columnMenu])

  const activeFilterCount = useMemo(
    () => Object.values(filters).filter(value => String(value || '').trim()).length,
    [filters]
  )

  const displayRows = useMemo(() => {
    let rows = state.rows

    const activeFilters = Object.entries(filters).filter(([, value]) => String(value || '').trim())
    if (activeFilters.length > 0) {
      rows = rows.filter(row => (
        activeFilters.every(([columnIndex, filterText]) => (
          cellMatchesFilter(row[Number(columnIndex)], filterText)
        ))
      ))
    }

    if (sort) {
      const columnName = state.columns[sort.columnIndex]
      const schemaColumn = getSchemaColumn(table, columnName)
      const family = getColumnTypeFamily(schemaColumn?.dataType)
      rows = [...rows].sort((rowA, rowB) => (
        compareCells(
          rowA[sort.columnIndex],
          rowB[sort.columnIndex],
          family,
          sort.direction
        )
      ))
    }

    return rows
  }, [state.rows, state.columns, filters, sort, table])

  const footerLabel = buildFooterLabel({
    loadedCount: state.rows.length,
    displayCount: displayRows.length,
    sort,
    columns: state.columns,
    atLimit: state.rows.length === ROW_LIMIT,
    refreshing: state.refreshing,
    activeFilterCount
  })

  const hasLoadedData = !state.loading && state.columns.length > 0
  const showTable = hasLoadedData || (state.refreshing && state.columns.length > 0)
  const refreshDisabled = state.loading || state.refreshing

  function openColumnMenu(e, columnIndex) {
    e.stopPropagation()
    if (columnMenu?.columnIndex === columnIndex) {
      setColumnMenu(null)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    setColumnMenu({
      columnIndex,
      x: Math.min(rect.left, window.innerWidth - 240),
      y: Math.min(rect.bottom + 4, window.innerHeight - 320)
    })
  }

  function handleSort(columnIndex, direction) {
    setSort({ columnIndex, direction })
  }

  function handleFilterChange(columnIndex, value) {
    setFilters(prev => {
      const next = { ...prev, [columnIndex]: value }
      if (!String(value || '').trim()) delete next[columnIndex]
      return next
    })
  }

  function clearAllFilters() {
    setFilters({})
  }

  function clearSort() {
    setSort(null)
  }

  function handleBackdropClick(e) {
    if (e.target !== e.currentTarget) return
    if (columnMenu) {
      setColumnMenu(null)
      return
    }
    onClose()
  }

  function closeColumnMenu() {
    setColumnMenu(null)
  }

  return (
    <div
      ref={backdropRef}
      style={styles.backdrop}
      className="titlebar-no-drag"
      onClick={handleBackdropClick}
    >
      <div
        style={styles.modal}
        className="titlebar-no-drag"
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${objectTypeLabel(table).toLowerCase()} ${tableLabel(table)}`}
      >
        <div
          style={styles.header}
          onPointerDownCapture={() => {
            if (columnMenu) closeColumnMenu()
          }}
        >
          <div style={styles.titleWrap}>
            <span style={styles.eyebrow}>{objectTypeLabel(table)} Preview</span>
            <span style={styles.title}>{tableLabel(table)}</span>
          </div>
          <div style={styles.headerActions}>
            {activeFilterCount > 0 && (
              <button
                type="button"
                style={styles.textBtn}
                onClick={clearAllFilters}
                title="Clear all column filters"
              >
                Clear filters
              </button>
            )}
            {sort && (
              <button
                type="button"
                style={styles.textBtn}
                onClick={clearSort}
                title="Clear column sort"
              >
                Clear sort
              </button>
            )}
            {table.type === 'table' && onImportCsv && <button type="button" style={styles.textBtn} onClick={() => onImportCsv(table, () => loadRows({ isRefresh: true }))}>Import</button>}
            <button
              className="titlebar-no-drag"
              type="button"
              style={{
                ...styles.refreshBtn,
                ...(refreshDisabled ? styles.actionBtnDisabled : {})
              }}
              onClick={() => loadRows({ isRefresh: true })}
              disabled={refreshDisabled}
              title="Refresh preview data"
              aria-label="Refresh preview data"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={styles.actionIcon}
              >
                <path d="M11.2 5.2A4.5 4.5 0 0 0 3.4 3.8L2.2 5"/>
                <path d="M2.2 2.2V5h2.8"/>
                <path d="M2.8 8.8a4.5 4.5 0 0 0 7.8 1.4l1.2-1.2"/>
                <path d="M11.8 11.8V9H9"/>
              </svg>
            </button>
            <button
              className="titlebar-no-drag"
              type="button"
              style={styles.closeBtn}
              onClick={onClose}
              title="Close"
              aria-label="Close data preview"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 10 10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                style={styles.actionIcon}
              >
                <path d="M2 2l6 6M8 2l-6 6" strokeLinecap="round"/>
              </svg>
            </button>
          </div>
        </div>

        <div style={styles.body}>
          {state.loading && (
            <div style={styles.centerState}>Loading...</div>
          )}
          {!state.loading && state.error && !showTable && (
            <div style={styles.errorState}>
              <span style={styles.errorLabel}>Error</span>
              <span style={styles.errorText}>{state.error}</span>
            </div>
          )}
          {showTable && (
            <>
              {state.error && (
                <div style={styles.refreshError}>
                  Refresh failed: {state.error}
                </div>
              )}
              <div style={styles.tableScroll}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      {state.columns.map((column, columnIndex) => {
                        const schemaColumn = getSchemaColumn(table, column)
                        const hasFilter = !!String(filters[columnIndex] || '').trim()
                        const isSorted = sort?.columnIndex === columnIndex
                        const sortArrow = isSorted ? (sort.direction === 'asc' ? '↑' : '↓') : null
                        return (
                          <th key={column} style={styles.th}>
                            <button
                              type="button"
                              data-column-menu-trigger
                              data-column-index={columnIndex}
                              style={{
                                ...styles.thBtn,
                                ...(hasFilter || isSorted ? styles.thBtnActive : {})
                              }}
                              onClick={(e) => openColumnMenu(e, columnIndex)}
                              title={`Sort or filter ${column}`}
                              aria-label={`Sort or filter ${column}`}
                            >
                              <span style={styles.thLabel}>{column}</span>
                              {(hasFilter || isSorted) && (
                                <span style={styles.thIndicators}>
                                  {hasFilter && <span style={styles.filterDot} aria-hidden="true" />}
                                  {sortArrow && <span style={styles.sortArrow}>{sortArrow}</span>}
                                </span>
                              )}
                              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                                <path d="M2 3.5h6M2 5h6M2 6.5h6" strokeLinecap="round"/>
                              </svg>
                            </button>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((row, rowIndex) => (
                      <tr key={rowIndex} style={rowIndex % 2 === 1 ? styles.trAlt : undefined}>
                        {state.columns.map((column, columnIndex) => {
                          const value = formatCellValue(row[columnIndex])
                          return (
                            <td key={`${column}-${columnIndex}`} style={styles.td} title={value || undefined}>
                              {value === null ? <span style={styles.nullVal}>NULL</span> : value}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {displayRows.length === 0 && (
                  <div style={styles.centerState}>
                    {activeFilterCount > 0 ? 'No rows match the active filters.' : 'No rows returned.'}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div style={styles.footer}>{footerLabel}</div>

        {columnMenu && (
          <>
            <div
              style={styles.menuDismissOverlay}
              className="titlebar-no-drag"
              onPointerDown={closeColumnMenu}
              aria-hidden="true"
            />
            <div
              ref={menuRef}
              style={{ ...styles.columnMenuWrap, left: columnMenu.x, top: columnMenu.y }}
            >
              <ColumnHeaderMenu
                columnName={state.columns[columnMenu.columnIndex]}
                columnIndex={columnMenu.columnIndex}
                dataType={getSchemaColumn(table, state.columns[columnMenu.columnIndex])?.dataType}
                sort={sort}
                filterValue={filters[columnMenu.columnIndex] || ''}
                onSort={handleSort}
                onFilterChange={handleFilterChange}
                onClearFilter={(columnIndex) => handleFilterChange(columnIndex, '')}
                onClearSort={clearSort}
                onClose={closeColumnMenu}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const styles = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 900,
    background: 'rgba(0,0,0,0.55)'
  },
  modal: {
    position: 'fixed',
    top: '5%',
    left: '5%',
    right: '5%',
    bottom: '5%',
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-lg)',
    boxShadow: 'var(--shadow-float)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    isolation: 'isolate'
  },
  menuDismissOverlay: {
    position: 'absolute',
    inset: 0,
    zIndex: 100,
    background: 'transparent',
    cursor: 'default'
  },
  header: {
    minHeight: 52,
    padding: '9px 14px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexShrink: 0
  },
  titleWrap: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    flex: 1
  },
  headerActions: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0
  },
  eyebrow: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--color-accent)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  title: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--color-text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  textBtn: {
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontFamily: 'inherit',
    cursor: 'pointer',
    padding: '4px 6px',
    borderRadius: 'var(--border-radius-sm)'
  },
  refreshBtn: {
    width: 32,
    height: 32,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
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
  actionIcon: {
    pointerEvents: 'none'
  },
  closeBtn: {
    width: 32,
    height: 32,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  body: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden'
  },
  centerState: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
    fontSize: 12,
    color: 'var(--color-text-tertiary)',
    fontFamily: 'monospace'
  },
  errorState: {
    margin: 14,
    padding: 12,
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-error-bg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4
  },
  refreshError: {
    margin: '10px 14px 0',
    padding: '8px 10px',
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-error-bg)',
    color: 'var(--color-error-text)',
    fontSize: 11,
    fontFamily: 'monospace',
    flexShrink: 0
  },
  errorLabel: {
    fontSize: 10,
    fontWeight: 700,
    color: 'var(--color-error-text-dark)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  errorText: {
    fontSize: 11,
    lineHeight: 1.5,
    color: 'var(--color-error-text)',
    fontFamily: 'monospace'
  },
  tableScroll: {
    flex: 1,
    overflowX: 'auto',
    overflowY: 'auto'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 11,
    fontFamily: 'monospace'
  },
  th: {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    padding: 0,
    background: 'var(--color-background-secondary)',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    verticalAlign: 'bottom'
  },
  thBtn: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    padding: '6px 10px',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontWeight: 600,
    fontFamily: 'inherit',
    textAlign: 'left',
    whiteSpace: 'nowrap'
  },
  thBtnActive: {
    color: 'var(--color-accent)'
  },
  thLabel: {
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  thIndicators: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0
  },
  filterDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    background: 'var(--color-accent)'
  },
  sortArrow: {
    fontSize: 10,
    lineHeight: 1
  },
  trAlt: {
    background: 'var(--color-background-secondary)'
  },
  td: {
    padding: '4px 10px',
    maxWidth: 240,
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-primary)',
    fontSize: 11,
    lineHeight: 1.5,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  nullVal: {
    color: 'var(--color-text-tertiary)',
    fontStyle: 'italic'
  },
  footer: {
    minHeight: 30,
    padding: '7px 14px',
    borderTop: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-tertiary)',
    fontSize: 10,
    fontFamily: 'monospace',
    flexShrink: 0
  },
  columnMenuWrap: {
    position: 'fixed',
    zIndex: 1100
  },
  columnMenu: {
    width: 228,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    padding: 6
  },
  columnMenuTitle: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-primary)',
    padding: '5px 7px 2px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  columnMenuMeta: {
    fontSize: 10,
    color: 'var(--color-text-tertiary)',
    padding: '0 7px 6px',
    fontFamily: 'monospace'
  },
  columnMenuSectionLabel: {
    fontSize: 9,
    fontWeight: 700,
    color: 'var(--color-text-tertiary)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    padding: '4px 7px 3px'
  },
  columnMenuItem: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    borderRadius: 'var(--border-radius-sm)',
    padding: '7px 8px',
    display: 'flex',
    alignItems: 'center',
    cursor: 'pointer',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  columnMenuItemActive: {
    background: 'var(--color-background-secondary)',
    color: 'var(--color-accent)'
  },
  columnMenuLink: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    padding: '4px 8px 6px',
    cursor: 'pointer',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontFamily: 'inherit',
    textAlign: 'left'
  },
  columnMenuInput: {
    width: 'calc(100% - 14px)',
    margin: '2px 7px 6px',
    padding: '6px 8px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    fontSize: 11,
    fontFamily: 'monospace',
    outline: 'none'
  },
  columnMenuDivider: {
    height: '0.5px',
    background: 'var(--color-border-tertiary)',
    margin: '4px 0'
  }
}
