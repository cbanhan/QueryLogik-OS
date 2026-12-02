import { sqlDraftCheckMode } from '../../../shared/sqlDraftChecks.mjs'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ChartBlock from './ChartBlock'
import RichResponseBlock from './RichResponseBlock'

const AdvancedChartBlock = lazy(() => import('./AdvancedChartBlock'))

const AgentAvatar = () => (
  <div style={styles.avatar}>
    <svg width="13" height="13" viewBox="0 0 12 12" fill="none">
      <circle cx="6" cy="4" r="2.2" fill="#2563eb"/>
      <path d="M2 10.5c0-2.2 1.8-4 4-4s4 1.8 4 4" stroke="#2563eb" strokeWidth="1.4" strokeLinecap="round"/>
    </svg>
  </div>
)

const PREVIEW_ROWS = 10

function getBlockKey(block, index) {
  if (block?.id) return block.id
  if (block?.type === 'tool_call') return `tool-${index}-${block.sql || block.redisKey || block.redisPattern || ''}`
  if (block?.type === 'chart') return `chart-${index}-${block.config?.title || block.config?.type || ''}`
  if (block?.type === 'report') return `report-${index}-${block.reportId || block.title || ''}`
  if (block?.type === 'rich_response') return `rich-response-${index}-${block.title || ''}`
  return `text-${index}-${String(block?.content || '').slice(0, 24)}`
}

function PinIcon({ filled = false }) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
      <path d="M5.4 2.2h5.2l-.8 3.4 2 2v1H8.7v4.9L8 14.3l-.7-.8V8.6H4.2v-1l2-2-.8-3.4Z" strokeLinejoin="round"/>
    </svg>
  )
}

function DataTable({ columns, rows, isPinned, onTogglePin, showPin = Boolean(onTogglePin), blockId, highlighted, modelContextMode, modelRowsIncluded, profileRowsScanned }) {
  const [expanded, setExpanded] = useState(false)
  const [copyState, setCopyState] = useState('idle')
  const copyTimer = useRef(null)
  const needsTruncation = rows.length > PREVIEW_ROWS
  const visibleRows = needsTruncation && !expanded ? rows.slice(0, PREVIEW_ROWS) : rows

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    }
  }, [])

  function toCsv() {
    const escape = value => {
      const stringValue = value === null || value === undefined ? '' : String(value)
      return /[",\n\r]/.test(stringValue) ? `"${stringValue.replace(/"/g, '""')}"` : stringValue
    }
    const header = columns.map(escape).join(',')
    const body = rows.map(row => row.map(escape).join(',')).join('\n')
    return `${header}\n${body}`
  }

  function toJson() {
    return JSON.stringify(
      rows.map(row => Object.fromEntries(columns.map((column, i) => [column, row[i]]))),
      null,
      2
    )
  }

  function toTsv() {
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

  async function copyForSpreadsheet() {
    try {
      await copyText(toTsv())
      setCopyState('copied')
    } catch (err) {
      console.error('Failed to copy table data', err)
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

  return (
    <div id={blockId ? `result-${blockId}` : undefined} data-result-block-id={blockId} style={{ ...styles.card, ...(highlighted ? styles.highlightedResult : {}) }}>
      <div style={styles.cardHeader}>
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#2563eb" strokeWidth="1.5">
          <rect x="1" y="1" width="12" height="12" rx="1.5"/>
          <line x1="1" y1="5" x2="13" y2="5"/>
          <line x1="5" y1="5" x2="5" y2="13"/>
        </svg>
        <span style={styles.cardHeaderLabel}>{rows.length} row{rows.length !== 1 ? 's' : ''}</span>
        <div style={styles.exportBtns}>
          <button
            style={styles.exportBtn}
            onClick={() => download(toCsv(), 'export.csv', 'text/csv;charset=utf-8')}
            title="Download CSV"
            aria-label="Download table as CSV"
          >
            CSV
          </button>
          <button
            style={styles.exportBtn}
            onClick={() => download(toJson(), 'export.json', 'application/json;charset=utf-8')}
            title="Download JSON"
            aria-label="Download table as JSON"
          >
            JSON
          </button>
          <button
            style={styles.exportBtn}
            onClick={copyForSpreadsheet}
            title="Copy table for spreadsheet paste"
            aria-label="Copy table results for spreadsheet paste"
          >
            {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Failed' : 'Copy'}
          </button>
          {showPin && (
            <button
              type="button"
              style={{
                ...styles.pinBtn,
                ...(isPinned ? styles.pinBtnActive : {}),
                ...(!onTogglePin ? styles.pinBtnDisabled : {})
              }}
              onClick={onTogglePin}
              disabled={!onTogglePin}
              title={!onTogglePin ? 'Pin available when the response finishes' : isPinned ? 'Unpin result' : 'Pin result'}
              aria-label={!onTogglePin ? 'Pin available when the response finishes' : isPinned ? 'Unpin table result' : 'Pin table result'}
              aria-pressed={isPinned}
            >
              <PinIcon filled={isPinned} />
            </button>
          )}
        </div>
      </div>
      {modelContextMode === 'large_result' && (
        <div style={styles.largeResultNotice}>
          The full result is shown here and used for exports. Claude reasoned from {Number.isFinite(modelRowsIncluded) ? modelRowsIncluded : 'up to 100'} representative rows and a bounded local profile{Number.isFinite(profileRowsScanned) ? ` of ${profileRowsScanned} rows` : ''}.
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table style={styles.table}>
          <thead>
            <tr>
              {columns.map(col => <th key={col} style={styles.th}>{col}</th>)}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} style={styles.td}>
                    {cell === null ? <span style={styles.null}>null</span> : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {needsTruncation && (
          <div style={styles.truncFooter}>
            {!expanded && (
              <span style={styles.truncNote}>{rows.length - PREVIEW_ROWS} more rows</span>
            )}
            <button style={styles.expandBtn} onClick={() => setExpanded(e => !e)}>
              {expanded ? 'Show less' : `Show all ${rows.length} rows`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function ToolCallBlock({ collapseSqlQueries = false, block, onReferenceInChat, onSaveSql, onOpenInSql, onCheckSql, sqlCheckDisabled, isPinned, onTogglePin, showPin, highlighted }) {
  const [sqlExpanded, setSqlExpanded] = useState(!collapseSqlQueries)
  useEffect(() => setSqlExpanded(!collapseSqlQueries), [collapseSqlQueries])
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef(null)
  const isRunning = block.status === 'running'
  const isError = block.status === 'error'
  const isDraft = block.status === 'draft'
  const isRedis = Boolean(block.redisAction)

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    }
  }, [])

  const handleCopySql = async () => {
    if (!block.sql && !isRedis) return

    try {
      await navigator.clipboard.writeText(block.sql || `${block.redisAction}: ${block.redisKey || block.redisPattern || ''}`)
      setCopied(true)
    } catch (err) {
      console.error('Failed to copy SQL', err)
      return
    }

    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopied(false), 1400)
  }

  return (
    <div style={styles.toolBlock}>
      <div style={styles.toolHeader}>
        {isRunning ? (
          <span style={styles.toolSpinner}>⟳</span>
        ) : isError ? (
          <span style={{ color: '#dc2626', fontSize: 'var(--chat-fs-meta)' }}>✕</span>
        ) : isDraft ? (
          <span style={{ color: 'var(--color-accent)', fontSize: 'var(--chat-fs-meta)' }}>◇</span>
        ) : (
          <span style={{ color: '#16a34a', fontSize: 'var(--chat-fs-meta)' }}>✓</span>
        )}
        <span style={styles.toolLabel}>
          {isRedis
            ? isRunning ? 'Reading Redis...' : isError ? 'Redis read failed' : 'Redis read'
            : isRunning ? 'Querying database…' : isError ? 'Query failed' : isDraft ? 'Suggested SQL' : 'Query ran'}
        </span>
        {block.databaseName && (
          <span style={styles.databasePill}>{block.databaseName}</span>
        )}
        {!isRedis && block.sql && (
          <button type="button" style={styles.refBtn} aria-expanded={sqlExpanded}
            onClick={() => setSqlExpanded(value => !value)}>
            {sqlExpanded ? 'Hide SQL' : 'Show SQL'}
          </button>
        )}
        {!isRunning && (
          <div style={styles.toolActions}>
            {(block.sql || isRedis) && (
              <button
                style={styles.copyBtn}
                onClick={handleCopySql}
                title={copied ? 'Copied' : isRedis ? 'Copy Redis reference' : 'Copy SQL'}
                aria-label={copied ? 'Copied' : isRedis ? 'Copy Redis reference' : 'Copy SQL'}
              >
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="5" y="3" width="7" height="9" rx="1.2"/>
                  <path d="M3 10.5H2.2A1.2 1.2 0 0 1 1 9.3V2.2A1.2 1.2 0 0 1 2.2 1h5.1A1.2 1.2 0 0 1 8.5 2.2V3"/>
                </svg>
              </button>
            )}
            {copied && <span style={styles.copiedLabel}>Copied</span>}
            {onSaveSql && block.sql && (
              <button style={styles.refBtn} onClick={() => onSaveSql(block.sql)}>
                Save
              </button>
            )}
            {isDraft && onOpenInSql && block.sql && (
              <button style={styles.refBtnPrimary} onClick={() => onOpenInSql(block.sql)}>
                Open in SQL
              </button>
            )}
            {isDraft && onCheckSql && block.sql && (
              <button type="button" style={{ ...styles.refBtnPrimary, ...(sqlCheckDisabled ? { opacity: 0.5, cursor: 'default' } : {}) }}
                disabled={sqlCheckDisabled}
                title={sqlDraftCheckMode(block.sql) === 'test' ? 'Run this draft with the AI and check its results' : 'After running this draft manually, check the resulting database state without making changes'}
                onClick={() => onCheckSql(block)}>
                {sqlDraftCheckMode(block.sql) === 'test' ? 'Test Query' : 'Verify Change'}
              </button>
            )}
            {onReferenceInChat && block.sql && (
              <button style={styles.refBtn} onClick={() => onReferenceInChat(block.sql)}>
                Reference in chat
              </button>
            )}
          </div>
        )}
      </div>
      {(isRedis || sqlExpanded) && <pre style={styles.sqlPre}>
        {isRedis
          ? block.redisAction === 'scan' ? `SCAN MATCH ${block.redisPattern || '*'}` : `GET KEY ${block.redisKey || ''}`
          : block.sql}
      </pre>}
      {isDraft && block.summary && (
        <div style={styles.toolNote}>{block.summary}</div>
      )}
      {isError && block.error && (
        <div style={styles.toolError}>{block.error}</div>
      )}
      {block.result && (
        <DataTable columns={block.result.columns} rows={block.result.rows} isPinned={isPinned} onTogglePin={onTogglePin} showPin={showPin} blockId={block.id} highlighted={highlighted} modelContextMode={block.modelContextMode} modelRowsIncluded={block.modelRowsIncluded} profileRowsScanned={block.profileRowsScanned} />
      )}
      {block.redisResult && (
        <RedisResult result={block.redisResult} />
      )}
    </div>
  )
}

function RedisResult({ result }) {
  const isScan = Array.isArray(result.keys)
  const value = result.value
  return (
    <div style={styles.redisResult}>
      {isScan ? (
        <>
          <div style={styles.redisMeta}>
            {result.count || 0} key{result.count === 1 ? '' : 's'} matched {result.pattern || '*'}
            {result.truncated ? ' · truncated' : ''}
          </div>
          <div style={styles.redisKeyList}>
            {(result.keys || []).slice(0, 80).map(key => (
              <span key={key} style={styles.redisKeyPill}>{key}</span>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={styles.redisMeta}>
            <span style={styles.redisType}>{result.type || 'unknown'}</span>
            {result.key ? ` ${result.key}` : ''}
            {Number.isFinite(result.ttl) && result.ttl >= 0 ? ` · TTL ${result.ttl}s` : ' · no TTL'}
            {Number.isFinite(result.length) ? ` · ${result.length} item${result.length === 1 ? '' : 's'}` : ''}
            {result.truncated ? ' · preview truncated' : ''}
          </div>
          <pre style={styles.redisValue}>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
        </>
      )}
    </div>
  )
}

function ReportMessageBlock({ block, onOpenReport }) {
  const label = block.status === 'updated' ? 'Report updated' : 'Report created'
  return (
    <div style={styles.reportBlock}>
      <div style={styles.reportHeader}>
        <span style={styles.reportIcon}>
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M3 1.5h5.2L11 4.3v8.2H3z"/>
            <path d="M8 1.5v3h3"/>
            <path d="M4.8 7h4.4M4.8 9.2h3.5"/>
          </svg>
        </span>
        <div style={styles.reportTitleGroup}>
          <div style={styles.reportLabel}>{label}</div>
          <div style={styles.reportTitle}>{block.title || 'Untitled report'} · v{block.version || 1}</div>
        </div>
        {onOpenReport && block.reportId && (
          <button style={styles.refBtnPrimary} onClick={() => onOpenReport(block.reportId)}>
            Open report
          </button>
        )}
      </div>
      {block.summary && <div style={styles.reportSummary}>{block.summary}</div>}
    </div>
  )
}

export function ActivityStrip({ phase, step, startTime }) {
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

  const labels = {
    thinking: 'Thinking...',
    querying: 'Running query...',
    reviewing: 'Reviewing results...',
    building_report: 'Building report...',
    writing: 'Writing response...',
    working: 'Working...'
  }

  return (
    <div style={styles.activityStrip}>
      <span style={styles.activityDot} />
      <span style={styles.activityLabel}>{labels[phase] || 'Working...'}</span>
      {step > 0 && <span style={styles.activityStep}>Step {step}</span>}
      <span style={styles.activityTimer}>{elapsed}s</span>
    </div>
  )
}

export default function MessageBubble({ collapseSqlQueries = false, chartLookup, message, onReferenceInChat, onSaveSql, onOpenInSql, onCheckSql, sqlCheckDisabled, onOpenReport, sessionId, scopeKey, pinnedBlockIds, onTogglePin, highlightedBlockId }) {
  if (message.role === 'user') {
    return (
      <div style={styles.userWrap}>
        <div style={styles.userBubble}>
          {typeof message.content === 'string' ? message.content : JSON.stringify(message.content)}
        </div>
      </div>
    )
  }

  const blocks = Array.isArray(message.content) ? message.content : [{ type: 'text', content: message.content }]

  return (
    <div style={styles.aiWrap}>
      <AgentAvatar />
      <div style={styles.aiBody}>
        <div style={styles.aiLabel}>DATA AGENT</div>
        {blocks.map((block, i) => {
          const blockKey = getBlockKey(block, i)
          if (block.type === 'text') {
            return <div key={blockKey} style={styles.aiText}><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ({node, ...p}) => <table className="md-table" {...p} /> }}>{block.content}</ReactMarkdown></div>
          }
          if (block.type === 'tool_call') {
            const pinnable = block.status === 'done' && !block.redisAction && block.result && block.id && message.id
            return <ToolCallBlock collapseSqlQueries={collapseSqlQueries} key={blockKey} block={block} onReferenceInChat={onReferenceInChat} onSaveSql={onSaveSql} onOpenInSql={onOpenInSql} onCheckSql={onCheckSql ? block => onCheckSql(block, message.id) : undefined} sqlCheckDisabled={sqlCheckDisabled} isPinned={pinnedBlockIds?.has(block.id)} onTogglePin={pinnable && onTogglePin ? () => onTogglePin({ messageId: message.id, blockId: block.id }) : undefined} showPin={Boolean(pinnable)} highlighted={highlightedBlockId === block.id} />
          }
          if (block.type === 'chart_reference') {
            const source = chartLookup?.get(block.chartId)
            if (!source) return null
            return <Suspense key={blockKey} fallback={<p>Loading chart…</p>}><AdvancedChartBlock
              config={source.block.config} blockId={source.block.id} displayId={block.id}
              messageId={source.messageId} sessionId={sessionId} scopeKey={scopeKey} /></Suspense>
          }
          if (block.type === 'advanced_chart') {
            return <Suspense key={blockKey} fallback={<p>Loading chart…</p>}><AdvancedChartBlock config={block.config} blockId={block.id} revision={block.revision} messageId={message.id} sessionId={sessionId} scopeKey={scopeKey} isPinned={pinnedBlockIds?.has(block.id)} onTogglePin={block.id && message.id && onTogglePin ? () => onTogglePin({ messageId: message.id, blockId: block.id }) : undefined} showPin highlighted={highlightedBlockId === block.id} /></Suspense>
          }
          if (block.type === 'chart') {
            return <ChartBlock key={blockKey} blockId={block.id} config={block.config} isPinned={pinnedBlockIds?.has(block.id)} onTogglePin={block.id && message.id && onTogglePin ? () => onTogglePin({ messageId: message.id, blockId: block.id }) : undefined} showPin highlighted={highlightedBlockId === block.id} />
          }
          if (block.type === 'report') {
            return <ReportMessageBlock key={blockKey} block={block} onOpenReport={onOpenReport} />
          }
          if (block.type === 'rich_response') {
            return <RichResponseBlock key={blockKey} block={block} sessionId={sessionId} scopeKey={scopeKey} messageId={message.id} />
          }
          return null
        })}
      </div>
    </div>
  )
}

// Streaming placeholder while the assistant is typing
export function StreamingBubble({
  blocks,
  collapseSqlQueries = false,
  chartLookup,
  isThinking,
  onReferenceInChat,
  onSaveSql,
  onOpenInSql,
  onCheckSql,
  onOpenReport,
  sessionId,
  scopeKey
}) {
  return (
    <div style={styles.aiWrap}>
      <AgentAvatar />
      <div style={styles.aiBody}>
        <div style={styles.aiLabel}>DATA AGENT</div>
        {blocks.map((block, i) => {
          const blockKey = getBlockKey(block, i)
          if (block.type === 'text') {
            return (
              <div key={blockKey} style={styles.aiText}>
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ({node, ...p}) => <table className="md-table" {...p} /> }}>{block.content}</ReactMarkdown>
                {isThinking && blocks.length - 1 === i ? <span style={styles.cursor}>|</span> : null}
              </div>
            )
          }
          if (block.type === 'tool_call') {
            return <ToolCallBlock collapseSqlQueries={collapseSqlQueries} key={blockKey} block={block} onReferenceInChat={onReferenceInChat} onSaveSql={onSaveSql} onOpenInSql={onOpenInSql} onCheckSql={onCheckSql} sqlCheckDisabled={true} showPin={Boolean(block.result && !block.redisAction)} />
          }
          if (block.type === 'chart_reference') {
            const source = chartLookup?.get(block.chartId)
            if (!source) return null
            return <Suspense key={blockKey} fallback={<p>Loading chart…</p>}><AdvancedChartBlock
              config={source.block.config} blockId={source.block.id} displayId={block.id}
              messageId={source.messageId} sessionId={sessionId} scopeKey={scopeKey} /></Suspense>
          }
          if (block.type === 'advanced_chart') {
            return <Suspense key={blockKey} fallback={<p>Loading chart…</p>}><AdvancedChartBlock config={block.config} blockId={block.id} revision={block.revision} showPin /></Suspense>
          }
          if (block.type === 'chart') {
            return <ChartBlock key={blockKey} config={block.config} showPin />
          }
          if (block.type === 'report') {
            return <ReportMessageBlock key={blockKey} block={block} onOpenReport={onOpenReport} />
          }
          if (block.type === 'rich_response') {
            return <RichResponseBlock key={blockKey} block={block} sessionId={sessionId} scopeKey={scopeKey} />
          }
          return null
        })}
      </div>
    </div>
  )
}

const styles = {
  userWrap: { display: 'flex', justifyContent: 'flex-end' },
  userBubble: {
    maxWidth: '72%',
    background: 'var(--color-accent)', color: 'white',
    borderRadius: '18px 18px 4px 18px',
    padding: '10px 15px', fontSize: 'var(--chat-font-size)', lineHeight: 1.5,
    boxShadow: '0 2px 8px rgba(37,99,235,0.25)'
  },
  aiWrap: { display: 'flex', gap: 10, alignItems: 'flex-start', maxWidth: '100%' },
  avatar: {
    width: 26, height: 26, minWidth: 26,
    borderRadius: '50%', background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    marginTop: 1,
    boxShadow: '0 1px 4px rgba(37,99,235,0.12)'
  },
  aiBody: { flex: 1, minWidth: 0 },
  aiLabel: {
    fontSize: 'var(--chat-fs-caption)', fontWeight: 500,
    color: 'var(--color-text-tertiary)',
    marginBottom: 5, letterSpacing: '0.04em'
  },
  aiText: { fontSize: 'var(--chat-font-size)', color: 'var(--color-text-primary)', lineHeight: 1.65, marginBottom: 6 },
  card: {
    background: 'var(--color-background-primary)',
    border: '1px solid var(--color-glass-border)',
    borderTop: '1px solid var(--color-glass-border-top)',
    borderRadius: 'var(--border-radius-lg)',
    overflow: 'hidden', marginBottom: 6,
    boxShadow: 'var(--shadow-island-sm)'
  },
  cardHeader: {
    padding: '8px 12px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex', alignItems: 'center', gap: 7,
    background: 'var(--color-background-secondary)'
  },
  cardHeaderLabel: { fontSize: 'var(--chat-fs-meta)', fontWeight: 500, color: 'var(--color-text-secondary)' },
  exportBtns: { marginLeft: 'auto', display: 'flex', gap: 5 },
  exportBtn: {
    fontSize: 'var(--chat-fs-caption)', fontWeight: 600, padding: '2px 7px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
    letterSpacing: '0.03em'
  },
  pinBtn: {
    width: 24,
    height: 22,
    padding: 0,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-tertiary)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  pinBtnActive: {
    color: 'var(--color-accent)',
    borderColor: 'var(--color-accent-border)',
    background: 'var(--color-accent-light)'
  },
  pinBtnDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed'
  },
  highlightedResult: {
    outline: '2px solid color-mix(in srgb, var(--color-accent) 55%, transparent)',
    outlineOffset: 3,
    borderRadius: 'var(--border-radius-lg)',
    transition: 'outline-color 180ms ease'
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 'var(--chat-fs-table)' },
  th: {
    background: 'var(--color-background-secondary)', color: 'var(--color-text-secondary)',
    fontWeight: 500, padding: '6px 12px', textAlign: 'left',
    borderBottom: '0.5px solid var(--color-border-tertiary)', fontSize: 'var(--chat-fs-meta)',
    whiteSpace: 'nowrap'
  },
  td: {
    padding: '6px 12px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-primary)', maxWidth: 300,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
  },
  null: { color: 'var(--color-text-tertiary)', fontStyle: 'italic' },
  truncFooter: {
    padding: '6px 12px',
    borderTop: '0.5px solid var(--color-border-tertiary)',
    display: 'flex', alignItems: 'center', gap: 10,
    background: 'var(--color-background-secondary)'
  },
  truncNote: {
    fontSize: 'var(--chat-fs-meta)',
    color: 'var(--color-text-tertiary)',
  },
  expandBtn: {
    fontSize: 'var(--chat-fs-meta)', fontWeight: 500,
    padding: '2px 9px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-accent)', cursor: 'pointer', fontFamily: 'inherit',
    marginLeft: 'auto'
  },
  toolBlock: {
    background: 'var(--color-background-secondary)',
    border: '1px solid var(--color-glass-border)',
    borderTop: '1px solid var(--color-glass-border-top)',
    borderRadius: 'var(--border-radius-md)',
    marginBottom: 8, overflow: 'hidden',
    boxShadow: 'var(--shadow-island-sm)'
  },
  toolHeader: {
    padding: '7px 12px',
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7,
    borderBottom: '0.5px solid var(--color-border-tertiary)'
  },
  toolLabel: { fontSize: 'var(--chat-fs-meta)', color: 'var(--color-text-secondary)', fontWeight: 500 },
  databasePill: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-accent)',
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 999,
    padding: '1px 7px',
    maxWidth: 160,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  toolActions: {
    marginLeft: 'auto',
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6
  },
  copyBtn: {
    width: 22, height: 22, padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)', background: 'var(--color-background-primary)',
    color: 'var(--color-accent)', cursor: 'pointer', fontFamily: 'inherit'
  },
  copiedLabel: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-tertiary)',
    whiteSpace: 'nowrap'
  },
  refBtn: {
    fontSize: 'var(--chat-fs-caption)', padding: '2px 8px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 12, background: 'var(--color-background-primary)',
    color: 'var(--color-accent)', cursor: 'pointer', fontFamily: 'inherit'
  },
  refBtnPrimary: {
    fontSize: 'var(--chat-fs-meta)',
    fontWeight: 600,
    lineHeight: 1.15,
    padding: '4px 14px',
    minHeight: 28,
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 15,
    background: 'var(--color-accent)',
    color: 'white',
    cursor: 'pointer',
    fontFamily: 'inherit',
    boxShadow: '0 1px 2px rgba(37, 99, 235, 0.2)'
  },
  toolSpinner: { fontSize: 'var(--chat-fs-table)', color: 'var(--color-accent)', animation: 'spin 1s linear infinite' },
  sqlPre: {
    padding: '8px 12px', fontSize: 'var(--chat-fs-meta)', fontFamily: 'monospace',
    color: 'var(--color-code-text)', background: 'var(--color-code-bg)',
    whiteSpace: 'pre-wrap', wordBreak: 'break-all',
    borderBottom: '0.5px solid var(--color-border-tertiary)'
  },
  toolError: { padding: '7px 12px', fontSize: 'var(--chat-fs-meta)', color: '#dc2626' },
  toolNote: { padding: '7px 12px', fontSize: 'var(--chat-fs-meta)', color: 'var(--color-text-secondary)', background: 'var(--color-background-primary)' },
  largeResultNotice: {
    padding: '7px 12px',
    fontSize: 'var(--chat-fs-caption)',
    lineHeight: 1.4,
    color: 'var(--color-text-secondary)',
    background: 'var(--color-accent-light)',
    borderBottom: '0.5px solid var(--color-accent-border)'
  },
  redisResult: { borderTop: '0.5px solid var(--color-border-tertiary)', padding: 10, background: 'var(--color-background-primary)' },
  redisMeta: { fontSize: 'var(--chat-fs-meta)', color: 'var(--color-text-secondary)', marginBottom: 8 },
  redisType: { color: '#dc2626', fontWeight: 700 },
  redisKeyList: { display: 'flex', flexWrap: 'wrap', gap: 5 },
  redisKeyPill: {
    maxWidth: 220,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'monospace',
    fontSize: 'var(--chat-fs-caption)',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 999,
    padding: '2px 7px',
    color: 'var(--color-text-secondary)',
    background: 'var(--color-background-secondary)'
  },
  redisValue: {
    margin: 0,
    maxHeight: 260,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    fontSize: 'var(--chat-fs-table)',
    lineHeight: 1.45,
    color: 'var(--color-text-primary)'
  },
  reportBlock: {
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-lg)',
    overflow: 'hidden',
    marginBottom: 6
  },
  reportHeader: {
    padding: '10px 12px',
    display: 'flex',
    alignItems: 'center',
    gap: 9
  },
  reportIcon: {
    width: 24,
    height: 24,
    borderRadius: 7,
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  reportTitleGroup: {
    flex: 1,
    minWidth: 0
  },
  reportLabel: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-tertiary)',
    fontWeight: 650,
    textTransform: 'uppercase',
    letterSpacing: '0.04em'
  },
  reportTitle: {
    marginTop: 2,
    fontSize: 'var(--chat-fs-table)',
    color: 'var(--color-text-primary)',
    fontWeight: 650,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  reportSummary: {
    padding: '0 12px 10px 45px',
    fontSize: 'var(--chat-fs-meta)',
    color: 'var(--color-text-secondary)',
    lineHeight: 1.45
  },
  cursor: { opacity: 1, animation: 'blink 1s step-end infinite', marginLeft: 1 },
  activityStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    minHeight: 20,
    marginBottom: 8,
    padding: '4px 0'
  },
  activityDot: {
    width: 6, height: 6, borderRadius: '50%',
    background: 'var(--color-accent)',
    animation: 'bounce 1.2s ease-in-out infinite',
    flexShrink: 0
  },
  activityLabel: {
    fontSize: 'var(--chat-fs-meta)',
    color: 'var(--color-text-secondary)',
    fontWeight: 500
  },
  activityStep: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-accent)',
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 999,
    padding: '1px 6px',
    whiteSpace: 'nowrap'
  },
  activityTimer: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-tertiary)',
    marginLeft: 'auto',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap'
  }
}
