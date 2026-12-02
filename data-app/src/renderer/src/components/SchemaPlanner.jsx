import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ModelPicker from './ModelPicker'

const WHEEL_ZOOM_SENSITIVITY = 0.0018
const WHEEL_ZOOM_MIN_FACTOR = 0.96
const WHEEL_ZOOM_MAX_FACTOR = 1.04
const SPACE_PAN_SPEED = 0.9
const CANVAS_MIN_WIDTH = 6000
const CANVAS_MIN_HEIGHT = 4200
const CANVAS_CONTENT_PADDING = 900
const MIN_ZOOM = 0.2
const MAX_ZOOM = 2.4
const TABLE_WIDTH = 292
const TABLE_HEADER_HEIGHT = 43
const COLUMN_ROW_HEIGHT = 34
const COLUMN_LIST_PADDING_TOP = 5
const DEFAULT_TABLE_X = 420
const DEFAULT_TABLE_Y = 260
const DEFAULT_TABLE_COL_GAP = 360
const DEFAULT_TABLE_ROW_GAP = 300
const SCHEMA_PROMPT_EXAMPLES = [
  'Create me a users table with user ID, email, and username.',
  'Create me an accounts table with account ID, account name, plan, and created date.',
  'Create me an orders table with order ID, user ID, status, total, and ordered date.'
]
const SCHEMA_PROMPT_TYPE_MS = 32
const SCHEMA_PROMPT_ERASE_MS = 18
const SCHEMA_PROMPT_HOLD_MS = 1450
const SCHEMA_PROMPT_NEXT_MS = 320
const PLANNER_MARKDOWN_COMPONENTS = {
  table: ({ node, ...props }) => <table className="md-table" {...props} />
}

function defaultTablePosition(index) {
  return {
    x: DEFAULT_TABLE_X + ((index % 3) * DEFAULT_TABLE_COL_GAP),
    y: DEFAULT_TABLE_Y + (Math.floor(index / 3) * DEFAULT_TABLE_ROW_GAP)
  }
}

function slugifyFilePart(value = '') {
  return String(value || 'schema-plan')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'schema-plan'
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

function tableId(table = {}) {
  if (table.id) return table.id
  if (table.schema && table.schema !== 'public') return `${table.schema}.${table.name}`
  return table.name
}

function displayTableName(table = {}) {
  return table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name
}

function relationKey(rel = {}, index = 0) {
  return `${rel.from || ''}->${rel.to || ''}:${index}`
}

function columnHighlightKey(table, columnName) {
  return `${tableId(table)}.${columnName}`
}

function flattenSchemaTree(schemaTree = []) {
  return Array.isArray(schemaTree) ? schemaTree : []
}

function normalizeColumn(column = {}) {
  return {
    name: String(column.name || '').trim(),
    type: String(column.type || column.dataType || '').trim() || 'text',
    dataType: String(column.type || column.dataType || '').trim() || 'text',
    primary: column.primary === true,
    notNull: column.notNull === true || column.nullable === false,
    unique: column.unique === true,
    foreignKey: typeof column.foreignKey === 'string' ? column.foreignKey.trim() : undefined
  }
}

function normalizePlan(plan = {}) {
  return {
    tables: Array.isArray(plan.tables)
      ? plan.tables.map((table, index) => {
          const fallback = defaultTablePosition(index)
          return {
            id: tableId(table),
            schema: table.schema,
            name: String(table.name || '').trim(),
            type: ['table', 'view', 'materialized_view'].includes(table.type) ? table.type : 'table',
            layer: table.layer === 'existing' ? 'existing' : 'planned',
            x: Number.isFinite(Number(table.x)) ? Number(table.x) : fallback.x,
            y: Number.isFinite(Number(table.y)) ? Number(table.y) : fallback.y,
            columns: Array.isArray(table.columns) ? table.columns.map(normalizeColumn).filter(column => column.name) : []
          }
        }).filter(table => table.name)
      : [],
    relationships: Array.isArray(plan.relationships)
      ? plan.relationships.map(rel => ({
          from: String(rel.from || '').trim(),
          to: String(rel.to || '').trim()
        })).filter(rel => rel.from && rel.to)
      : []
  }
}

function normalizeTableSchemaExport(table = {}) {
  return {
    id: tableId(table),
    schema: table.schema,
    name: String(table.name || '').trim(),
    type: ['table', 'view', 'materialized_view'].includes(table.type) ? table.type : 'table',
    layer: table.layer === 'existing' ? 'existing' : 'planned',
    columns: Array.isArray(table.columns) ? table.columns.map(normalizeColumn).filter(column => column.name) : []
  }
}

function existingTableToPlanTable(table, index, existingPositions = new Map()) {
  const id = tableId(table)
  const existing = existingPositions.get(id)
  const fallback = defaultTablePosition(index)
  return {
    id,
    schema: table.schema,
    name: table.name,
    type: table.type || 'table',
    layer: 'existing',
    x: existing?.x ?? fallback.x,
    y: existing?.y ?? fallback.y,
    columns: (table.columns || []).map(normalizeColumn)
  }
}

function mergePlan(current, incoming) {
  const currentPlan = normalizePlan(current)
  const incomingPlan = normalizePlan(incoming)
  const existingById = new Map(currentPlan.tables.map(table => [tableId(table), table]))

  return {
    tables: incomingPlan.tables.map((table, index) => {
      const id = tableId(table)
      const existing = existingById.get(id) || existingById.get(table.name)
      return {
        ...table,
        id,
        layer: existing?.layer === 'existing' ? 'existing' : table.layer,
        x: existing?.x ?? table.x,
        y: existing?.y ?? table.y
      }
    }),
    relationships: incomingPlan.relationships
  }
}

function parseRelationRef(ref = '', tables = []) {
  const parts = String(ref).split('.').filter(Boolean)
  if (parts.length < 2) return null
  const column = parts[parts.length - 1]
  const tableRef = parts.slice(0, -1).join('.')
  const table = tables.find(item => tableId(item) === tableRef)
    || tables.find(item => item.name === tableRef)
    || tables.find(item => `${item.schema}.${item.name}` === tableRef)
  return table ? { table, column } : null
}

function columnCenterY(table, columnName) {
  const columns = table.columns || []
  const columnIndex = Math.max(0, columns.findIndex(column => column.name === columnName))
  return (table.y || 0) + TABLE_HEADER_HEIGHT + COLUMN_LIST_PADDING_TOP + (columnIndex * COLUMN_ROW_HEIGHT) + (COLUMN_ROW_HEIGHT / 2)
}

function tableRect(table, dimensions) {
  const measured = dimensions[tableId(table)] || {}
  return {
    x: table.x || 0,
    y: table.y || 0,
    width: measured.width || TABLE_WIDTH,
    height: measured.height || TABLE_HEADER_HEIGHT + COLUMN_LIST_PADDING_TOP + ((table.columns || []).length * COLUMN_ROW_HEIGHT) + 8
  }
}

function relationshipPort(from, to, dimensions) {
  const fromRect = tableRect(from.table, dimensions)
  const toRect = tableRect(to.table, dimensions)
  const fromCenter = {
    x: fromRect.x + (fromRect.width / 2),
    y: fromRect.y + (fromRect.height / 2)
  }
  const toCenter = {
    x: toRect.x + (toRect.width / 2),
    y: toRect.y + (toRect.height / 2)
  }
  const fromOnLeft = fromCenter.x < toCenter.x

  return {
    start: {
      x: fromOnLeft ? fromRect.x + fromRect.width : fromRect.x,
      y: columnCenterY(from.table, from.column),
      dirX: fromOnLeft ? 1 : -1,
      dirY: 0
    },
    end: {
      x: fromOnLeft ? toRect.x : toRect.x + toRect.width,
      y: columnCenterY(to.table, to.column),
      dirX: fromOnLeft ? -1 : 1,
      dirY: 0
    }
  }
}

function relationshipPath(start, end) {
  const distance = Math.hypot(end.x - start.x, end.y - start.y)
  const handle = Math.max(48, Math.min(140, distance * 0.34))
  const c1 = {
    x: start.x + (start.dirX * handle),
    y: start.y + (start.dirY * handle)
  }
  const c2 = {
    x: end.x + (end.dirX * handle),
    y: end.y + (end.dirY * handle)
  }
  return `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`
}

function RelationshipLine({ rel, index, plan, dimensions, highlighted, onHover, onLeave }) {
  const from = parseRelationRef(rel.from, plan.tables)
  const to = parseRelationRef(rel.to, plan.tables)
  if (!from || !to) return null

  const { start, end } = relationshipPort(from, to, dimensions)
  const d = relationshipPath(start, end)
  const key = relationKey(rel, index)

  return (
    <g onMouseEnter={() => onHover?.(key, from, to)} onMouseLeave={onLeave}>
      <path d={d} fill="none" stroke="transparent" strokeWidth="14" strokeLinecap="round" pointerEvents="stroke" />
      <path d={d} fill="none" stroke="rgba(18,18,22,0.3)" strokeWidth={highlighted ? 6 : 4.4} strokeLinecap="round" pointerEvents="none" />
      <path d={d} fill="none" stroke={highlighted ? 'rgba(125,211,252,0.95)' : 'rgba(236,240,248,0.76)'} strokeWidth={highlighted ? 2.6 : 1.7} strokeLinecap="round" pointerEvents="none" />
      <circle cx={start.x} cy={start.y} r={highlighted ? 4.4 : 3.6} fill="#4b4b55" stroke={highlighted ? 'rgba(125,211,252,0.98)' : 'rgba(236,240,248,0.88)'} strokeWidth="1.5" pointerEvents="none" />
      <circle cx={end.x} cy={end.y} r={highlighted ? 4.4 : 3.6} fill="#4b4b55" stroke={highlighted ? 'rgba(125,211,252,0.98)' : 'rgba(236,240,248,0.88)'} strokeWidth="1.5" pointerEvents="none" />
    </g>
  )
}

function TableBox({
  table,
  zoom,
  spacePanning,
  onDragEnd,
  onMeasure,
  onRemove,
  onCopyTable,
  onDownloadTable,
  copied,
  highlighted,
  highlightedColumns
}) {
  const ref = useRef(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (!ref.current) return
    const rect = ref.current.getBoundingClientRect()
    onMeasure(tableId(table), { width: rect.width / zoom, height: rect.height / zoom })
  }, [table, zoom, onMeasure])

  function handleMouseDown(e) {
    if (spacePanning) return
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const baseX = table.x || 0
    const baseY = table.y || 0

    function move(moveEvent) {
      const nextX = Math.max(16, baseX + (moveEvent.clientX - startX) / zoom)
      const nextY = Math.max(16, baseY + (moveEvent.clientY - startY) / zoom)
      onDragEnd(tableId(table), nextX, nextY, false)
    }

    function up(upEvent) {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      const nextX = Math.max(16, baseX + (upEvent.clientX - startX) / zoom)
      const nextY = Math.max(16, baseY + (upEvent.clientY - startY) / zoom)
      onDragEnd(tableId(table), nextX, nextY, true)
    }

    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }

  const isExisting = table.layer === 'existing'
  return (
    <div
      ref={ref}
      style={{
        ...styles.tableBox,
        ...(hovered ? styles.tableBoxHover : {}),
        left: table.x,
        top: table.y,
        ...(highlighted ? styles.tableBoxHighlighted : {})
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        style={{ ...styles.tableHeader, ...(isExisting ? styles.tableHeaderExisting : {}) }}
        onMouseDown={handleMouseDown}
      >
        <span style={styles.tableTitle}>{displayTableName(table)}</span>
        <span style={styles.tableHeaderActions}>
          {isExisting ? (
            <span style={styles.layerBadge}>DB</span>
          ) : (
            <>
              <button
                type="button"
                style={{
                  ...styles.tableHeaderActionBtn,
                }}
                onMouseDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation()
                  onCopyTable(table)
                }}
                title={`Copy ${displayTableName(table)} schema`}
                aria-label={`Copy ${displayTableName(table)} schema`}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                style={{
                  ...styles.tableHeaderActionBtn,
                }}
                onMouseDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation()
                  onDownloadTable(table)
                }}
                title={`Download ${displayTableName(table)} schema`}
                aria-label={`Download ${displayTableName(table)} schema`}
              >
                Download
              </button>
            </>
          )}
          <button
            type="button"
            style={styles.removeTableBtn}
            onMouseDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation()
              onRemove(tableId(table))
            }}
            title="Remove from canvas"
            aria-label={`Remove ${displayTableName(table)} from canvas`}
          >
            x
          </button>
        </span>
      </div>
      <div style={styles.columnList}>
        {(table.columns || []).map(column => {
          const isColumnHighlighted = highlightedColumns?.has(columnHighlightKey(table, column.name))
          return (
          <div
            key={column.name}
            style={{
              ...styles.columnRow,
              ...(column.foreignKey ? styles.columnRowForeignKey : {}),
              ...(isColumnHighlighted ? styles.columnRowHighlighted : {})
            }}
          >
            <div style={styles.columnNameWrap}>
              <span style={{ ...styles.columnName, ...(column.primary ? styles.columnNamePrimary : {}) }}>{column.name}</span>
              {column.foreignKey && <span style={styles.inlineKey}>FK</span>}
            </div>
            <div style={styles.columnMeta}>
              <span style={styles.columnType}>{column.type || column.dataType}</span>
              {column.primary && <span style={styles.badgePk}>PK</span>}
              {column.notNull && <span style={styles.badgeMuted}>NN</span>}
              {column.unique && <span style={styles.badgeMuted}>UQ</span>}
            </div>
          </div>
        )})}
      </div>
    </div>
  )
}

function PlannerActivity({ label, startTime }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!startTime) {
      setElapsed(0)
      return undefined
    }

    function updateElapsed() {
      setElapsed(Math.max(0, Math.floor((Date.now() - startTime) / 1000)))
    }

    updateElapsed()
    const id = setInterval(updateElapsed, 1000)
    return () => clearInterval(id)
  }, [startTime])

  return (
    <div style={styles.plannerActivity}>
      <span style={styles.plannerActivityDot} />
      <span style={styles.plannerActivityLabel}>{label}</span>
      <span style={styles.plannerActivityTimer}>{elapsed}s</span>
    </div>
  )
}

function MessageThread({ messages, streamingText, isStreaming, streamingStartTime }) {
  const bottomRef = useRef(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, streamingText, isStreaming])

  const activityLabel = streamingText ? 'Writing response...' : 'Thinking...'

  return (
    <div style={styles.messageThread}>
      {messages.map((message, index) => {
        const visibleBlocks = Array.isArray(message.content)
          ? message.content.filter(block => block?.type !== 'schema_plan' && String(block?.content || '').trim())
          : null
        const hasVisibleContent = Array.isArray(message.content)
          ? visibleBlocks.length > 0
          : String(message.content || '').trim()
        if (!hasVisibleContent) return null

        return (
          <div key={index} style={{ ...styles.messageRow, ...(message.role === 'user' ? styles.messageRowUser : {}) }}>
            <div style={{ ...styles.messageBubble, ...(message.role === 'user' ? styles.messageBubbleUser : {}) }}>
              {Array.isArray(message.content)
                ? visibleBlocks.map((block, blockIndex) => message.role === 'assistant'
                    ? (
                      <div key={blockIndex} className="schema-planner-markdown">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={PLANNER_MARKDOWN_COMPONENTS}>
                          {block.content || ''}
                        </ReactMarkdown>
                      </div>
                    )
                    : <div key={blockIndex}>{block.content || ''}</div>
                  )
                : message.role === 'assistant'
                  ? (
                    <div className="schema-planner-markdown">
                      <ReactMarkdown remarkPlugins={[remarkGfm]} components={PLANNER_MARKDOWN_COMPONENTS}>
                        {message.content}
                      </ReactMarkdown>
                    </div>
                  )
                  : message.content}
            </div>
          </div>
        )
      })}
      {isStreaming && (
        <div style={styles.messageRow}>
          <div style={styles.messageBubble}>
            {streamingText ? (
              <div className="schema-planner-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={PLANNER_MARKDOWN_COMPONENTS}>
                  {streamingText}
                </ReactMarkdown>
              </div>
            ) : (
              <span style={styles.thinkingText}>Thinking...</span>
            )}
          </div>
        </div>
      )}
      {isStreaming && (
        <div style={styles.stickyPlannerActivity}>
          <PlannerActivity label={activityLabel} startTime={streamingStartTime} />
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  )
}

export default function SchemaPlanner({
  connKey,
  scopeKeyPrefix = 'schemaPlanner',
  title = 'Schema Planner',
  schemaTree = [],
  model,
  onModelChange,
  onError,
  onBack,
  pendingCanvasTable,
  onPendingCanvasTableConsumed
}) {
  const schemaScopeKey = connKey ? `${scopeKeyPrefix}:${connKey}` : null
  const [plan, setPlan] = useState({ tables: [], relationships: [] })
  const [activeId, setActiveId] = useState(null)
  const [messages, setMessages] = useState([])
  const [streamingText, setStreamingText] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamingStartTime, setStreamingStartTime] = useState(null)
  const [input, setInput] = useState('')
  const [placeholderAnimation, setPlaceholderAnimation] = useState({
    exampleIndex: 0,
    charCount: 0,
    isDeleting: false
  })
  const [loadAllDialog, setLoadAllDialog] = useState(false)
  const [inlineError, setInlineError] = useState(null)
  const [dimensions, setDimensions] = useState({})
  const [highlightedId, setHighlightedId] = useState(null)
  const [viewport, setViewport] = useState({ x: 80, y: 80, zoom: 1 })
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [addSearch, setAddSearch] = useState('')
  const [schemaCopied, setSchemaCopied] = useState(false)
  const [copiedTableId, setCopiedTableId] = useState(null)
  const [isExportingPng, setIsExportingPng] = useState(false)
  const [hoveredRelationKey, setHoveredRelationKey] = useState(null)
  const [highlightedColumns, setHighlightedColumns] = useState(new Set())
  const [spacePanning, setSpacePanning] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const activeIdRef = useRef(null)
  const planRef = useRef(plan)
  const addMenuRef = useRef(null)
  const canvasScrollRef = useRef(null)
  const inputRef = useRef(null)
  const panStartRef = useRef({ x: 0, y: 0, viewportX: 0, viewportY: 0 })
  const tables = useMemo(() => flattenSchemaTree(schemaTree), [schemaTree])
  const hasImportableTables = tables.length > 0
  const filteredAddTables = useMemo(() => {
    const q = addSearch.trim().toLowerCase()
    if (!q) return tables
    return tables.filter(table => [
      displayTableName(table),
      table.name,
      table.schema,
      table.type,
      ...(table.columns || []).map(column => `${column.name} ${column.dataType || column.type || ''}`)
    ].filter(Boolean).join(' ').toLowerCase().includes(q))
  }, [tables, addSearch])
  const canvasTableIds = useMemo(() => new Set(plan.tables.map(table => tableId(table))), [plan.tables])
  const showPromptExamples = plan.tables.length === 0 && !input.trim()
  const activePromptExample = SCHEMA_PROMPT_EXAMPLES[placeholderAnimation.exampleIndex] || ''
  const promptPlaceholder = showPromptExamples ? activePromptExample.slice(0, placeholderAnimation.charCount) : ''

  useEffect(() => { activeIdRef.current = activeId }, [activeId])
  useEffect(() => { planRef.current = plan }, [plan])

  useEffect(() => {
    if (!showPromptExamples) return undefined

    const isFull = placeholderAnimation.charCount >= activePromptExample.length
    const isEmpty = placeholderAnimation.charCount <= 0
    const delay = isFull && !placeholderAnimation.isDeleting
      ? SCHEMA_PROMPT_HOLD_MS
      : isEmpty && placeholderAnimation.isDeleting
        ? SCHEMA_PROMPT_NEXT_MS
        : placeholderAnimation.isDeleting
          ? SCHEMA_PROMPT_ERASE_MS
          : SCHEMA_PROMPT_TYPE_MS

    const timer = window.setTimeout(() => {
      setPlaceholderAnimation(current => {
        const currentExample = SCHEMA_PROMPT_EXAMPLES[current.exampleIndex] || ''
        if (!current.isDeleting && current.charCount >= currentExample.length) {
          return { ...current, isDeleting: true }
        }
        if (current.isDeleting && current.charCount <= 0) {
          return {
            exampleIndex: (current.exampleIndex + 1) % SCHEMA_PROMPT_EXAMPLES.length,
            charCount: 0,
            isDeleting: false
          }
        }
        return {
          ...current,
          charCount: Math.max(0, current.charCount + (current.isDeleting ? -1 : 1))
        }
      })
    }, delay)

    return () => window.clearTimeout(timer)
  }, [activePromptExample.length, placeholderAnimation, showPromptExamples])

  useEffect(() => {
    if (!addMenuOpen) return
    function handleClick(e) {
      if (addMenuRef.current && addMenuRef.current.contains(e.target)) return
      setAddMenuOpen(false)
    }
    function handleKeydown(e) {
      if (e.key === 'Escape') setAddMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKeydown)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKeydown)
    }
  }, [addMenuOpen])

  useEffect(() => {
    function isEditableTarget(target) {
      const tag = target?.tagName?.toLowerCase()
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable
    }

    function handleKeydown(e) {
      if (e.code !== 'Space' || isEditableTarget(e.target)) return
      setSpacePanning(true)
      e.preventDefault()
    }

    function handleKeyup(e) {
      if (e.code !== 'Space') return
      setSpacePanning(false)
      setIsPanning(false)
    }

    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('keyup', handleKeyup)
    return () => {
      window.removeEventListener('keydown', handleKeydown)
      window.removeEventListener('keyup', handleKeyup)
    }
  }, [])

  useEffect(() => {
    if (!schemaScopeKey || !connKey) return
    let cancelled = false
    async function loadPlannerState() {
      const [list, saved] = await Promise.all([
        window.api.sessionsList(schemaScopeKey),
        window.api.schemaPlanGet(connKey)
      ])
      if (cancelled) return
      if (saved) setPlan(normalizePlan(saved))

      const first = Array.isArray(list) ? list[0] : null
      if (first?.id) {
        setActiveId(first.id)
        loadMessages(first.id)
        return
      }

      const session = await window.api.sessionsCreate({ title: title || 'Schema planner', scopeKey: schemaScopeKey })
      if (cancelled || !session?.id) return
      setActiveId(session.id)
      setMessages([])
    }
    loadPlannerState().catch(err => {
      if (cancelled) return
      const message = err?.message || 'Could not load schema planner session.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_PLANNER_ERROR', message, timestamp: Date.now() })
    })
    return () => { cancelled = true }
  }, [schemaScopeKey, connKey, title, onError])

  useEffect(() => {
    const unsub = window.api.onSchemaStream(evt => {
      if (!evt?.sessionId || evt.sessionId !== activeIdRef.current) {
        return
      }

      if (evt.type === 'text_delta') {
        setStreamingText(text => text + evt.text)
      } else if (evt.type === 'schema_plan') {
        const next = mergePlan(planRef.current, { tables: evt.tables || [], relationships: evt.relationships || [] })
        setPlan(next)
        window.api.schemaPlanSave(connKey, next)
      } else if (evt.type === 'done' || evt.type === 'stopped') {
        setIsStreaming(false)
        setStreamingStartTime(null)
        setStreamingText('')
        loadMessages(evt.sessionId)
      } else if (evt.type === 'error') {
        setIsStreaming(false)
        setStreamingStartTime(null)
        setInlineError(evt.error || 'Schema planner failed.')
        setStreamingText('')
        onError?.({ code: 'SCHEMA_PLANNER_ERROR', message: evt.error || 'Schema planner failed.', timestamp: Date.now() })
      }
    })
    return unsub
  }, [connKey, onError])

  useEffect(() => {
    if (!pendingCanvasTable) return
    addExistingTable(pendingCanvasTable)
    onPendingCanvasTableConsumed?.()
  }, [pendingCanvasTable, onPendingCanvasTableConsumed])

  async function loadMessages(id) {
    if (!schemaScopeKey || !id) return
    const loaded = await window.api.sessionsMessages(id, schemaScopeKey)
    setMessages(Array.isArray(loaded) ? loaded : [])
  }

  async function ensureSession() {
    if (activeId) return activeId
    if (!schemaScopeKey) return null
    const session = await window.api.sessionsCreate({ title: title || 'Schema planner', scopeKey: schemaScopeKey })
    if (!session?.id) return null
    setActiveId(session.id)
    setMessages([])
    return session.id
  }

  function savePlan(nextPlan) {
    setPlan(nextPlan)
    if (connKey) window.api.schemaPlanSave(connKey, nextPlan)
  }

  function addExistingTable(table) {
    const id = tableId(table)
    const current = normalizePlan(planRef.current)
    const existing = current.tables.find(item => tableId(item) === id)
    if (existing) {
      setHighlightedId(id)
      setTimeout(() => setHighlightedId(null), 900)
      return
    }
    const positions = new Map(current.tables.map(item => [tableId(item), item]))
    const next = {
      ...current,
      tables: [...current.tables, existingTableToPlanTable(table, current.tables.length, positions)]
    }
    savePlan(next)
    setHighlightedId(id)
    setTimeout(() => setHighlightedId(null), 900)
  }

  function removeTableFromCanvas(id) {
    const current = normalizePlan(planRef.current)
    const removed = current.tables.find(table => tableId(table) === id)
    if (!removed) return
    const tableRefs = new Set([
      tableId(removed),
      removed.name,
      removed.schema ? `${removed.schema}.${removed.name}` : removed.name
    ])
    const next = {
      tables: current.tables.filter(table => tableId(table) !== id),
      relationships: current.relationships.filter(rel => {
        const from = parseRelationRef(rel.from, current.tables)
        const to = parseRelationRef(rel.to, current.tables)
        return !tableRefs.has(from?.table ? tableId(from.table) : '') && !tableRefs.has(to?.table ? tableId(to.table) : '')
      })
    }
    savePlan(next)
  }

  function removeAllExistingTables() {
    const current = normalizePlan(planRef.current)
    const existingRefs = new Set()
    for (const table of current.tables) {
      if (table.layer !== 'existing') continue
      existingRefs.add(tableId(table))
      existingRefs.add(table.name)
      existingRefs.add(table.schema ? `${table.schema}.${table.name}` : table.name)
    }
    if (existingRefs.size === 0) return

    const nextTables = current.tables.filter(table => table.layer !== 'existing')
    const next = {
      tables: nextTables,
      relationships: current.relationships.filter(rel => {
        const from = parseRelationRef(rel.from, current.tables)
        const to = parseRelationRef(rel.to, current.tables)
        const fromId = from?.table ? tableId(from.table) : ''
        const toId = to?.table ? tableId(to.table) : ''
        return !existingRefs.has(fromId) && !existingRefs.has(toId)
      })
    }
    savePlan(next)
  }

  function loadAllExisting(force = false) {
    const sourceTables = filteredAddTables
    if (!force && sourceTables.length > 20) {
      setLoadAllDialog(true)
      return
    }
    const current = normalizePlan(planRef.current)
    const existingById = new Map(current.tables.map(table => [tableId(table), table]))
    const nextTables = [...current.tables]
    for (const table of sourceTables) {
      const id = tableId(table)
      if (existingById.has(id)) continue
      nextTables.push(existingTableToPlanTable(table, nextTables.length, existingById))
    }
    savePlan({ ...current, tables: nextTables })
    setLoadAllDialog(false)
  }

  function handleTableDragEnd(id, x, y, persist) {
    const next = {
      ...planRef.current,
      tables: planRef.current.tables.map(table => tableId(table) === id ? { ...table, x, y } : table)
    }
    setPlan(next)
    if (persist && connKey) window.api.schemaPlanSave(connKey, next)
  }

  function handleMeasure(id, size) {
    setDimensions(prev => {
      const existing = prev[id]
      if (existing?.width === size.width && existing?.height === size.height) return prev
      return { ...prev, [id]: size }
    })
  }

  function handleRelationHover(key, from, to) {
    setHoveredRelationKey(key)
    setHighlightedColumns(new Set([
      columnHighlightKey(from.table, from.column),
      columnHighlightKey(to.table, to.column)
    ]))
  }

  function handleRelationLeave() {
    setHoveredRelationKey(null)
    setHighlightedColumns(new Set())
  }

  function clampZoom(value) {
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(value.toFixed(2))))
  }

  function updateZoom(nextZoom, anchor = null) {
    const next = clampZoom(nextZoom)
    const viewportEl = canvasScrollRef.current
    if (!viewportEl) {
      setViewport(prev => ({ ...prev, zoom: next }))
      return
    }

    const rect = viewportEl.getBoundingClientRect()
    const anchorX = anchor ? anchor.clientX - rect.left : rect.width / 2
    const anchorY = anchor ? anchor.clientY - rect.top : rect.height / 2

    setViewport(prev => {
      if (next === prev.zoom) return prev
      const worldX = (anchorX - prev.x) / prev.zoom
      const worldY = (anchorY - prev.y) / prev.zoom
      return {
        x: anchorX - (worldX * next),
        y: anchorY - (worldY * next),
        zoom: next
      }
    })
  }

  function fitCanvasToPlan() {
    const viewportEl = canvasScrollRef.current
    if (!viewportEl || planRef.current.tables.length === 0) {
      setViewport({ x: 80, y: 80, zoom: 1 })
      return
    }

    const rect = viewportEl.getBoundingClientRect()
    const current = normalizePlan(planRef.current)
    const tableRects = current.tables.map(table => tableRect(table, dimensions))
    const minX = Math.min(...tableRects.map(item => item.x))
    const minY = Math.min(...tableRects.map(item => item.y))
    const maxX = Math.max(...tableRects.map(item => item.x + item.width))
    const maxY = Math.max(...tableRects.map(item => item.y + item.height))
    const contentWidth = Math.max(1, maxX - minX)
    const contentHeight = Math.max(1, maxY - minY)
    const padding = 160
    const nextZoom = clampZoom(Math.min(
      (rect.width - padding) / contentWidth,
      (rect.height - padding) / contentHeight,
      1.4
    ))

    setViewport({
      x: (rect.width / 2) - ((minX + contentWidth / 2) * nextZoom),
      y: (rect.height / 2) - ((minY + contentHeight / 2) * nextZoom),
      zoom: nextZoom
    })
  }

  function handleCanvasWheel(e) {
    e.preventDefault()
    const factor = Math.max(
      WHEEL_ZOOM_MIN_FACTOR,
      Math.min(WHEEL_ZOOM_MAX_FACTOR, Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY))
    )
    const next = viewport.zoom * factor
    updateZoom(next, e)
  }

  function handleCanvasMouseDown(e) {
    if (e.button !== 0 || !canvasScrollRef.current) return
    const isCanvasBackground = e.target === canvasScrollRef.current || e.target?.dataset?.schemaCanvas === 'surface'
    if (!spacePanning && !isCanvasBackground) return
    e.preventDefault()
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      viewportX: viewport.x,
      viewportY: viewport.y
    }
    setIsPanning(true)

    function move(moveEvent) {
      const dx = (moveEvent.clientX - panStartRef.current.x) * SPACE_PAN_SPEED
      const dy = (moveEvent.clientY - panStartRef.current.y) * SPACE_PAN_SPEED
      setViewport(prev => ({
        ...prev,
        x: panStartRef.current.viewportX + dx,
        y: panStartRef.current.viewportY + dy
      }))
    }

    function up() {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      setIsPanning(false)
    }

    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || isStreaming) return
    const sessionId = await ensureSession()
    if (!sessionId || !schemaScopeKey) return
    setInput('')
    setInlineError(null)
    setIsStreaming(true)
    setStreamingStartTime(Date.now())
    setStreamingText('')
    setMessages(prev => [...prev, { role: 'user', content: text }])
    const result = await window.api.schemaSend({
      sessionId,
      scopeKey: schemaScopeKey,
      message: text,
      model,
      currentPlan: normalizePlan(planRef.current)
    })
    if (result?.ok === false) {
      setIsStreaming(false)
      setStreamingStartTime(null)
      setInlineError(result.error || 'Schema planner failed.')
      onError?.({ code: 'SCHEMA_PLANNER_ERROR', message: result.error || 'Schema planner failed.', timestamp: Date.now() })
    }
  }

  async function handleStop() {
    await window.api.schemaChatStop()
  }

  function schemaJson() {
    return JSON.stringify(normalizePlan(planRef.current), null, 2)
  }

  function tableSchemaJson(table) {
    return JSON.stringify(normalizeTableSchemaExport(table), null, 2)
  }

  async function handleCopySchema() {
    try {
      await copyTextToClipboard(schemaJson())
      setSchemaCopied(true)
      setTimeout(() => setSchemaCopied(false), 1400)
    } catch (err) {
      const message = err?.message || 'Could not copy schema.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
    }
  }

  async function handleCopyTableSchema(table) {
    try {
      await copyTextToClipboard(tableSchemaJson(table))
      const id = tableId(table)
      setCopiedTableId(id)
      setTimeout(() => {
        setCopiedTableId(current => current === id ? null : current)
      }, 1400)
    } catch (err) {
      const message = err?.message || 'Could not copy table schema.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
    }
  }

  function handleDownloadTableSchema(table) {
    try {
      const blob = new Blob([tableSchemaJson(table)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${slugifyFilePart(displayTableName(table))}.schema.json`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
    } catch (err) {
      const message = err?.message || 'Could not download table schema.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
    }
  }

  function handleDownloadSchema() {
    try {
      const blob = new Blob([schemaJson()], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${slugifyFilePart(title)}.schema.json`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
    } catch (err) {
      const message = err?.message || 'Could not download schema.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
    }
  }

  async function handleExportPng() {
    if (isExportingPng) return
    const EXPORT_PADDING = 60
    const current = normalizePlan(planRef.current)

    if (current.tables.length === 0) {
      setInlineError('Canvas is empty - add tables before exporting.')
      return
    }

    setInlineError(null)
    setIsExportingPng(true)

    try {
      const rects = current.tables.map(table => tableRect(table, dimensions))
      const minX = Math.min(...rects.map(rect => rect.x))
      const minY = Math.min(...rects.map(rect => rect.y))
      const maxX = Math.max(...rects.map(rect => rect.x + rect.width))
      const maxY = Math.max(...rects.map(rect => rect.y + rect.height))
      const dx = -minX + EXPORT_PADDING
      const dy = -minY + EXPORT_PADDING
      const svgWidth = (maxX - minX) + EXPORT_PADDING * 2
      const svgHeight = (maxY - minY) + EXPORT_PADDING * 2

      const exportTables = current.tables.map(table => {
        const rect = tableRect(table, dimensions)
        return {
          name: table.name,
          schema: table.schema,
          layer: table.layer,
          x: rect.x + dx,
          y: rect.y + dy,
          width: rect.width,
          height: rect.height,
          columns: table.columns
        }
      })

      const exportRelationships = []
      for (const rel of current.relationships) {
        const from = parseRelationRef(rel.from, current.tables)
        const to = parseRelationRef(rel.to, current.tables)
        if (!from || !to) continue

        const { start, end } = relationshipPort(from, to, dimensions)
        const shiftedStart = { x: start.x + dx, y: start.y + dy, dirX: start.dirX, dirY: start.dirY }
        const shiftedEnd = { x: end.x + dx, y: end.y + dy, dirX: end.dirX, dirY: end.dirY }
        exportRelationships.push({
          d: relationshipPath(shiftedStart, shiftedEnd),
          startX: shiftedStart.x,
          startY: shiftedStart.y,
          endX: shiftedEnd.x,
          endY: shiftedEnd.y
        })
      }

      const result = await window.api.schemaExportPng({
        exportTables,
        exportRelationships,
        svgWidth,
        svgHeight,
        title
      })

      if (result?.ok === false && !result?.canceled) {
        const message = result.error || 'Could not export PNG.'
        setInlineError(message)
        onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
      }
    } catch (err) {
      const message = err?.message || 'Could not export PNG.'
      setInlineError(message)
      onError?.({ code: 'SCHEMA_EXPORT_ERROR', message, timestamp: Date.now() })
    } finally {
      setIsExportingPng(false)
    }
  }

  function focusPlannerPrompt() {
    inputRef.current?.focus()
  }

  const canvasWidth = Math.max(CANVAS_MIN_WIDTH, ...plan.tables.map(table => (table.x || 0) + CANVAS_CONTENT_PADDING), CANVAS_MIN_WIDTH)
  const canvasHeight = Math.max(CANVAS_MIN_HEIGHT, ...plan.tables.map(table => (table.y || 0) + CANVAS_CONTENT_PADDING), CANVAS_MIN_HEIGHT)

  return (
    <div className="schema-planner" style={styles.wrap}>
      <aside className="schema-planner-chat" style={styles.chatPanel}>
        <div className="schema-planner-chat-header" style={styles.chatHeader}>
          <div style={styles.plannerHeaderBrand}>
            {onBack && (
              <button
                type="button"
                className="titlebar-no-drag"
                style={styles.exitBtn}
                onClick={onBack}
                title="Exit schema planner"
                aria-label="Exit schema planner"
              >
                <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
                </svg>
              </button>
            )}
            <div style={styles.plannerHeaderText}>
              <div style={styles.panelTitle}>{title}</div>
              <div style={styles.panelSubtitle}>Single planner chat</div>
            </div>
          </div>
          <ModelPicker
            style={styles.modelSelect}
            value={model}
            onChange={onModelChange}
            disabled={isStreaming}
            placement="below"
          />
        </div>
        <MessageThread
          messages={messages}
          streamingText={streamingText}
          isStreaming={isStreaming}
          streamingStartTime={streamingStartTime}
        />
        {inlineError && <div style={styles.inlineError}>{inlineError}</div>}
        <div style={styles.inputRow}>
          <div style={styles.inputWrap}>
            <textarea
              ref={inputRef}
              style={styles.input}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleSend()
              }}
              placeholder={promptPlaceholder}
              disabled={isStreaming}
            />
            <button
              style={{
                ...styles.sendBtn,
                ...(!isStreaming && !input.trim() ? styles.sendBtnDisabled : {})
              }}
              onClick={isStreaming ? handleStop : handleSend}
              disabled={!isStreaming && !input.trim()}
              title={isStreaming ? 'Stop' : 'Send'}
              aria-label={isStreaming ? 'Stop schema planner' : 'Send message'}
            >
              {isStreaming ? (
                <span style={styles.stopIcon} />
              ) : (
                <svg width="15" height="15" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 7h7.5"/>
                  <path d="M7.2 3.7 10.5 7l-3.3 3.3"/>
                </svg>
              )}
            </button>
          </div>
        </div>
      </aside>

      <section className="schema-planner-canvas" style={styles.canvasPane}>
        <div className="schema-planner-toolbar" style={styles.toolbar}>
          <div>
            <div style={styles.toolbarTitle}>Schema Canvas</div>
            <div style={styles.toolbarMeta}>
              <span>{plan.tables.length} tables - {plan.relationships.length} relationships</span>
              <span style={styles.savedPill}>Autosaved</span>
            </div>
          </div>
          <div style={styles.toolbarActions}>
            <div style={styles.toolbarGroup}>
              {hasImportableTables && (
                <div style={styles.addMenuWrap} ref={addMenuRef}>
                  <button
                    type="button"
                    style={styles.toolbarBtn}
                    onClick={() => setAddMenuOpen(open => !open)}
                    title="Add database tables to canvas"
                  >
                    <span style={styles.toolbarIcon}>+</span>
                    <span>Add tables ({tables.length})</span>
                    <span style={styles.dropdownArrow}>v</span>
                  </button>
                  {addMenuOpen && (
                    <div style={styles.addMenu}>
                      <input
                        style={styles.addSearch}
                        value={addSearch}
                        onChange={e => setAddSearch(e.target.value)}
                        placeholder="Search tables..."
                        autoFocus
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        style={styles.addAllBtn}
                        onClick={() => loadAllExisting(false)}
                      >
                        Add all visible tables
                      </button>
                      <button
                        type="button"
                        style={{ ...styles.addAllBtn, ...styles.removeAllBtn }}
                        onClick={removeAllExistingTables}
                        disabled={!plan.tables.some(table => table.layer === 'existing')}
                      >
                        Remove all DB tables
                      </button>
                      <div style={styles.addList}>
                        {filteredAddTables.length === 0 ? (
                          <div style={styles.addEmpty}>No matching tables.</div>
                        ) : filteredAddTables.map(table => {
                          const id = tableId(table)
                          const added = canvasTableIds.has(id)
                          return (
                            <button
                              key={id}
                              type="button"
                              style={{ ...styles.addTableItem, ...(added ? styles.addTableItemAdded : {}) }}
                              onClick={() => added ? removeTableFromCanvas(id) : addExistingTable(table)}
                            >
                              <span style={styles.addTableName}>{displayTableName(table)}</span>
                              <span style={{ ...styles.addTableMeta, ...(added ? styles.addTableRemoveMeta : {}) }}>
                                {added ? 'Remove' : table.type || 'table'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                style={{
                  ...styles.toolbarBtn,
                }}
                onClick={handleCopySchema}
                title="Copy schema JSON"
              >
                <span style={styles.toolbarIcon}>{schemaCopied ? '✓' : '{}'}</span>
                <span>{schemaCopied ? 'Copied' : 'Copy schema'}</span>
              </button>
              <button
                type="button"
                style={{
                  ...styles.toolbarBtn,
                }}
                onClick={handleDownloadSchema}
                title="Download schema JSON"
              >
                <span style={styles.toolbarIcon}>↓</span>
                <span>Download Schema</span>
              </button>
              <button
                type="button"
                style={{
                  ...styles.toolbarBtn,
                  ...(isExportingPng ? styles.toolbarBtnDisabled : {})
                }}
                onClick={handleExportPng}
                title="Export canvas as PNG image"
                disabled={isExportingPng}
              >
                <span style={styles.toolbarIcon}>↗</span>
                <span>{isExportingPng ? 'Exporting' : 'Export as PNG'}</span>
              </button>
            </div>
            <div style={styles.toolbarGroup}>
              <button
                type="button"
                style={styles.toolbarBtn}
                onClick={fitCanvasToPlan}
                title="Fit schema to view"
              >
                <span style={styles.toolbarIcon}>□</span>
                <span>Fit</span>
              </button>
              <div style={styles.zoomControls}>
              <button style={styles.zoomBtn} onClick={() => updateZoom(viewport.zoom - 0.1)} title="Zoom out">-</button>
              <button style={styles.zoomValue} onClick={() => updateZoom(1)} title="Reset zoom">{Math.round(viewport.zoom * 100)}%</button>
              <button style={styles.zoomBtn} onClick={() => updateZoom(viewport.zoom + 0.1)} title="Zoom in">+</button>
              </div>
            </div>
          </div>
        </div>

        <div
          ref={canvasScrollRef}
          style={{
            ...styles.canvasScroll,
            ...(spacePanning ? styles.canvasScrollPannable : {}),
            ...(isPanning ? styles.canvasScrollPanning : {})
          }}
          onWheel={handleCanvasWheel}
          onMouseDown={handleCanvasMouseDown}
        >
          <div
            data-schema-canvas="surface"
            style={{
              ...styles.canvasWorld,
              width: canvasWidth,
              height: canvasHeight,
              transform: `matrix(${viewport.zoom}, 0, 0, ${viewport.zoom}, ${viewport.x}, ${viewport.y})`
            }}
          >
            <div data-schema-canvas="surface" style={{ ...styles.canvasInner, width: canvasWidth, height: canvasHeight }}>
              <svg style={styles.relationshipLayer} width={canvasWidth} height={canvasHeight}>
                {plan.relationships.map((rel, index) => (
                  <RelationshipLine
                    key={`${rel.from}-${rel.to}-${index}`}
                    rel={rel}
                    index={index}
                    plan={plan}
                    dimensions={dimensions}
                    highlighted={hoveredRelationKey === relationKey(rel, index)}
                    onHover={handleRelationHover}
                    onLeave={handleRelationLeave}
                  />
                ))}
              </svg>
              {plan.tables.map(table => (
                <TableBox
                  key={tableId(table)}
                  table={table}
                  zoom={viewport.zoom}
                  spacePanning={spacePanning}
                  onDragEnd={handleTableDragEnd}
                  onMeasure={handleMeasure}
                  onRemove={removeTableFromCanvas}
                  onCopyTable={handleCopyTableSchema}
                  onDownloadTable={handleDownloadTableSchema}
                  copied={copiedTableId === tableId(table)}
                  highlighted={highlightedId === tableId(table)}
                  highlightedColumns={highlightedColumns}
                />
              ))}
              {plan.tables.length === 0 && (
                <div style={styles.emptyCanvas}>
                  <div style={styles.emptyPanel}>
                    <div style={styles.emptyTitle}>Start your schema plan</div>
                    <div style={styles.emptyCopy}>
                      Describe the first table in chat, then arrange tables and relationships on the canvas.
                    </div>
                    <div style={styles.emptyActions}>
                      <button type="button" style={styles.emptyPrimaryBtn} onClick={focusPlannerPrompt}>
                        Ask AI to create schema
                      </button>
                      {hasImportableTables && (
                        <button type="button" style={styles.emptySecondaryBtn} onClick={() => setAddMenuOpen(true)}>
                          Add existing tables
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {loadAllDialog && (
        <div style={styles.dialogBackdrop}>
          <div style={styles.dialog}>
            <div style={styles.dialogTitle}>Load {filteredAddTables.length} tables?</div>
            <div style={styles.dialogCopy}>This will add every existing table and view to the schema canvas.</div>
            <div style={styles.dialogActions}>
              <button style={styles.dialogBtn} onClick={() => setLoadAllDialog(false)}>Cancel</button>
              <button style={{ ...styles.dialogBtn, ...styles.dialogBtnPrimary }} onClick={() => loadAllExisting(true)}>Load all</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const styles = {
  wrap: {
    minWidth: 0,
    minHeight: 0,
    height: '100%',
    display: 'grid',
    gridTemplateColumns: '370px minmax(0, 1fr)',
    background: '#46464f',
    position: 'relative'
  },
  chatPanel: {
    width: 370,
    minWidth: 320,
    maxWidth: 430,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    overflow: 'hidden',
    borderRight: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)'
  },
  chatHeader: {
    minHeight: 50,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: '0 12px',
    borderBottom: '0.5px solid var(--color-border-tertiary)'
  },
  panelSubtitle: { fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 },
  plannerHeaderBrand: {
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 8
  },
  plannerHeaderText: {
    minWidth: 0
  },
  exitBtn: {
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
  canvasPane: {
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    background: '#46464f',
    position: 'relative'
  },
  toolbar: {
    minHeight: 54,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    padding: '0 14px',
    borderBottom: '0.5px solid rgba(255,255,255,0.1)',
    background: 'rgba(32,32,37,0.84)',
    color: '#f7f7f8'
  },
  toolbarTitle: { fontSize: 13, fontWeight: 650 },
  toolbarMeta: { fontSize: 11, color: 'rgba(247,247,248,0.62)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 8 },
  savedPill: {
    height: 17,
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0 6px',
    borderRadius: 999,
    background: 'rgba(20,184,166,0.14)',
    border: '0.5px solid rgba(45,212,191,0.28)',
    color: '#99f6e4',
    fontSize: 10,
    fontWeight: 650
  },
  toolbarActions: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap', justifyContent: 'flex-end' },
  toolbarGroup: {
    height: 34,
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: 2,
    border: '0.5px solid rgba(255,255,255,0.12)',
    borderRadius: 9,
    background: 'rgba(255,255,255,0.055)'
  },
  addMenuWrap: { position: 'relative' },
  toolbarBtn: {
    height: 30,
    border: '0.5px solid rgba(255,255,255,0.14)',
    borderRadius: 7,
    background: 'rgba(255,255,255,0.075)',
    color: '#f4f4f5',
    padding: '0 9px',
    fontSize: 12,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    whiteSpace: 'nowrap',
    fontFamily: 'inherit'
  },
  toolbarBtnDisabled: {
    opacity: 0.62,
    cursor: 'default'
  },
  toolbarIcon: {
    minWidth: 14,
    color: 'rgba(244,244,245,0.72)',
    fontSize: 11,
    fontWeight: 800,
    textAlign: 'center'
  },
  dropdownArrow: { fontSize: 10, color: 'rgba(255,255,255,0.72)' },
  addMenu: {
    position: 'absolute',
    top: 36,
    right: 0,
    width: 320,
    maxHeight: 420,
    zIndex: 20,
    border: '0.5px solid rgba(255,255,255,0.18)',
    borderRadius: 9,
    background: '#24242a',
    boxShadow: '0 18px 40px rgba(0,0,0,0.32)',
    padding: 8,
    display: 'flex',
    flexDirection: 'column',
    gap: 8
  },
  addSearch: {
    height: 30,
    border: '0.5px solid rgba(255,255,255,0.16)',
    borderRadius: 7,
    background: '#19191d',
    color: '#f4f4f5',
    padding: '0 9px',
    fontSize: 12,
    outline: 'none'
  },
  addAllBtn: {
    height: 30,
    border: '0.5px solid rgba(255,255,255,0.14)',
    borderRadius: 7,
    background: 'rgba(255,255,255,0.08)',
    color: '#f4f4f5',
    cursor: 'pointer',
    fontSize: 12,
    textAlign: 'left',
    padding: '0 9px'
  },
  removeAllBtn: {
    color: '#fca5a5'
  },
  addList: { overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 322 },
  addEmpty: { color: 'rgba(255,255,255,0.58)', fontSize: 12, padding: '8px 4px' },
  addTableItem: {
    minHeight: 32,
    border: 'none',
    borderRadius: 7,
    background: 'transparent',
    color: '#f4f4f5',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: '0 8px',
    cursor: 'pointer',
    fontSize: 12
  },
  addTableItemAdded: { color: 'rgba(244,244,245,0.55)' },
  addTableName: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' },
  addTableMeta: { flexShrink: 0, color: 'rgba(244,244,245,0.58)', fontSize: 11 },
  addTableRemoveMeta: { color: '#fca5a5', fontWeight: 650 },
  zoomControls: {
    display: 'flex',
    alignItems: 'center',
    height: 30,
    border: '0.5px solid rgba(255,255,255,0.18)',
    borderRadius: 7,
    overflow: 'hidden',
    background: 'rgba(255,255,255,0.07)'
  },
  zoomBtn: {
    width: 30,
    height: 30,
    border: 'none',
    background: 'transparent',
    color: '#f4f4f5',
    cursor: 'pointer',
    fontSize: 16
  },
  zoomValue: {
    minWidth: 50,
    height: 30,
    border: 'none',
    borderLeft: '0.5px solid rgba(255,255,255,0.12)',
    borderRight: '0.5px solid rgba(255,255,255,0.12)',
    background: 'transparent',
    color: '#f4f4f5',
    cursor: 'pointer',
    fontSize: 12
  },
  modelSelect: {
    height: 30,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 7,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    padding: '0 8px',
    fontSize: 12
  },
  canvasScroll: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#4e4e58',
    cursor: 'grab',
    userSelect: 'none'
  },
  canvasScrollPannable: { cursor: 'grab' },
  canvasScrollPanning: { cursor: 'grabbing' },
  canvasWorld: {
    position: 'absolute',
    left: 0,
    top: 0,
    transformOrigin: '0 0',
    backgroundImage: [
      'linear-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)',
      'linear-gradient(90deg, rgba(255,255,255,0.09) 1px, transparent 1px)',
      'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)',
      'linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)'
    ].join(', '),
    backgroundSize: '200px 200px, 200px 200px, 40px 40px, 40px 40px'
  },
  canvasInner: { position: 'relative', minWidth: '100%', minHeight: '100%' },
  relationshipLayer: { position: 'absolute', inset: 0, pointerEvents: 'auto', zIndex: 0 },
  tableBox: {
    position: 'absolute',
    zIndex: 1,
    width: 292,
    borderRadius: 7,
    overflow: 'hidden',
    background: '#383840',
    boxShadow: '0 16px 34px rgba(0,0,0,0.23)',
    color: '#d7d7de',
    transition: 'box-shadow 160ms ease, outline-color 160ms ease, transform 160ms ease',
    outline: '1px solid rgba(255,255,255,0.055)'
  },
  tableBoxHover: {
    boxShadow: '0 18px 40px rgba(0,0,0,0.3)',
    outlineColor: 'rgba(255,255,255,0.12)'
  },
  tableBoxHighlighted: {
    boxShadow: '0 0 0 2px rgba(129,140,248,0.9), 0 16px 34px rgba(0,0,0,0.28)'
  },
  tableHeader: {
    height: 43,
    background: '#17171a',
    color: '#fff',
    padding: '0 15px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    cursor: 'grab',
    userSelect: 'none'
  },
  tableHeaderExisting: { background: '#202024' },
  tableTitle: { minWidth: 0, flex: 1, fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tableHeaderActions: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 },
  layerBadge: {
    height: 17,
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0 5px',
    borderRadius: 999,
    background: 'rgba(255,255,255,0.07)',
    border: '0.5px solid rgba(255,255,255,0.08)',
    fontSize: 9,
    letterSpacing: 0,
    color: 'rgba(255,255,255,0.62)'
  },
  tableHeaderActionBtn: {
    height: 22,
    border: '0.5px solid rgba(255,255,255,0.1)',
    borderRadius: 5,
    background: 'rgba(255,255,255,0.075)',
    color: 'rgba(255,255,255,0.78)',
    cursor: 'pointer',
    fontSize: 10,
    fontWeight: 650,
    lineHeight: '20px',
    padding: '0 6px',
    fontFamily: 'inherit'
  },
  removeTableBtn: {
    width: 18,
    height: 18,
    border: 'none',
    borderRadius: 5,
    background: 'rgba(255,255,255,0.08)',
    color: 'rgba(255,255,255,0.72)',
    cursor: 'pointer',
    fontSize: 12,
    lineHeight: '18px',
    padding: 0
  },
  columnList: { padding: '5px 0 8px' },
  columnRow: {
    minHeight: 34,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 14px',
    gap: 12,
    fontSize: 14,
    borderLeft: '2px solid transparent',
    transition: 'background 120ms ease, border-color 120ms ease'
  },
  columnRowForeignKey: {
    background: 'rgba(99,102,241,0.055)'
  },
  columnRowHighlighted: {
    background: 'rgba(125,211,252,0.14)',
    borderLeftColor: '#7dd3fc'
  },
  columnNameWrap: { minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 },
  columnName: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  columnNamePrimary: { fontWeight: 700, color: '#f3f3f5' },
  inlineKey: {
    height: 16,
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0 4px',
    borderRadius: 4,
    background: 'rgba(129,140,248,0.18)',
    color: '#c7d2fe',
    fontSize: 9,
    fontWeight: 750
  },
  columnMeta: { display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0, color: '#b8b8c0' },
  columnType: { fontSize: 13, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
  badgePk: { fontSize: 10, padding: '2px 4px', borderRadius: 4, background: 'rgba(250,204,21,0.24)', color: '#fde68a' },
  badgeMuted: { fontSize: 10, padding: '2px 4px', borderRadius: 4, background: 'rgba(255,255,255,0.15)', color: '#dddde3' },
  emptyCanvas: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,0.6)', pointerEvents: 'none' },
  emptyPanel: {
    width: 360,
    maxWidth: 'calc(100vw - 560px)',
    padding: 18,
    borderRadius: 10,
    background: 'rgba(31,31,36,0.72)',
    border: '0.5px solid rgba(255,255,255,0.12)',
    boxShadow: '0 18px 46px rgba(0,0,0,0.22)',
    pointerEvents: 'auto',
    textAlign: 'center'
  },
  emptyTitle: { fontSize: 15, color: '#f4f4f5', fontWeight: 750 },
  emptyCopy: { marginTop: 6, fontSize: 12, color: 'rgba(244,244,245,0.68)', lineHeight: 1.45 },
  emptyActions: { marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' },
  emptyPrimaryBtn: {
    height: 31,
    border: 'none',
    borderRadius: 7,
    background: 'var(--color-accent)',
    color: 'white',
    padding: '0 11px',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer'
  },
  emptySecondaryBtn: {
    height: 31,
    border: '0.5px solid rgba(255,255,255,0.16)',
    borderRadius: 7,
    background: 'rgba(255,255,255,0.08)',
    color: '#f4f4f5',
    padding: '0 11px',
    fontSize: 12,
    fontWeight: 650,
    cursor: 'pointer'
  },
  bottomPanel: {
    flexShrink: 0,
    borderTop: '0.5px solid rgba(255,255,255,0.12)',
    background: 'var(--color-background-primary)',
    display: 'flex',
    flexDirection: 'column'
  },
  bottomPanelOpen: { height: 292 },
  bottomPanelClosed: { height: 72 },
  panelHeader: { height: 32, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', borderBottom: '0.5px solid var(--color-border-tertiary)' },
  panelToggle: { width: 24, height: 24, border: 'none', background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontSize: 16 },
  panelTitle: { fontSize: 12, fontWeight: 650, color: 'var(--color-text-primary)' },
  messageThread: { flex: 1, minHeight: 0, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 },
  messageRow: { display: 'flex', justifyContent: 'flex-start' },
  messageRowUser: { justifyContent: 'flex-end' },
  messageBubble: {
    maxWidth: '90%',
    padding: '8px 10px',
    borderRadius: 12,
    background: 'var(--color-background-secondary)',
    border: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    lineHeight: 1.48,
    overflowWrap: 'anywhere'
  },
  messageBubbleUser: {
    maxWidth: '78%',
    background: 'var(--color-accent)',
    borderColor: 'rgba(37,99,235,0.38)',
    color: 'white',
    borderRadius: '14px 14px 4px 14px',
    whiteSpace: 'pre-wrap'
  },
  planBadge: { fontSize: 11, color: 'var(--color-accent)', fontWeight: 650 },
  thinkingText: { color: 'var(--color-text-secondary)', fontStyle: 'italic' },
  stickyPlannerActivity: {
    position: 'sticky',
    bottom: 0,
    paddingTop: 4,
    background: 'linear-gradient(180deg, rgba(0,0,0,0), var(--color-background-primary) 38%)'
  },
  plannerActivity: {
    minHeight: 28,
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '5px 8px',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 8,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    boxShadow: '0 6px 18px rgba(0,0,0,0.08)'
  },
  plannerActivityDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    background: 'var(--color-accent)',
    flexShrink: 0
  },
  plannerActivityLabel: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 11,
    fontWeight: 600
  },
  plannerActivityTimer: {
    marginLeft: 'auto',
    color: 'var(--color-text-tertiary)',
    fontSize: 10,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap'
  },
  inlineError: { padding: '0 12px 8px', color: 'var(--color-danger, #dc2626)', fontSize: 12 },
  inputRow: {
    minHeight: 112,
    flexShrink: 0,
    padding: 10,
    borderTop: '0.5px solid var(--color-border-tertiary)',
    boxSizing: 'border-box'
  },
  inputWrap: {
    position: 'relative',
    height: 92,
    minWidth: 0
  },
  input: {
    width: '100%',
    minHeight: 92,
    height: 92,
    resize: 'none',
    overflowY: 'auto',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 8,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    padding: '10px 50px 10px 12px',
    font: 'inherit',
    fontSize: 12,
    lineHeight: 1.45,
    boxSizing: 'border-box'
  },
  sendBtn: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 30,
    height: 30,
    border: 'none',
    borderRadius: '50%',
    background: 'var(--color-accent)',
    color: 'white',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box'
  },
  sendBtnDisabled: {
    opacity: 0.48,
    cursor: 'not-allowed'
  },
  stopIcon: {
    width: 9,
    height: 9,
    borderRadius: 2,
    background: 'currentColor',
    display: 'block'
  },
  dialogBackdrop: { position: 'absolute', inset: 0, zIndex: 10, background: 'rgba(0,0,0,0.32)', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  dialog: { width: 320, background: 'var(--color-background-primary)', border: '0.5px solid var(--color-border-secondary)', borderRadius: 10, padding: 16, boxShadow: '0 20px 50px rgba(0,0,0,0.24)' },
  dialogTitle: { fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)' },
  dialogCopy: { marginTop: 7, fontSize: 12, lineHeight: 1.45, color: 'var(--color-text-secondary)' },
  dialogActions: { marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 },
  dialogBtn: { height: 30, borderRadius: 7, border: '0.5px solid var(--color-border-secondary)', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', padding: '0 10px', cursor: 'pointer' },
  dialogBtnPrimary: { background: 'var(--color-accent)', color: 'white', borderColor: 'var(--color-accent)' }
}
