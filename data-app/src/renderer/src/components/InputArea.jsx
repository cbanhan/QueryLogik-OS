import ModelPicker from './ModelPicker'
import { useState, useRef, useEffect } from 'react'
import { findMentionIssues, mentionTableLabel, mentionToken } from '../../../shared/commandMentions.mjs'
import { getModelContextWindow } from '../../../shared/modelCatalog.mjs'

const CONTEXT_MODES = [
  { value: 'balanced', label: 'Balanced', title: 'Uses a small sample of results.' },
  { value: 'detailed', label: 'Detailed', title: 'Uses a larger sample of results.' },
  { value: 'full', label: 'Full', title: 'Uses the full current result.' }
]

function objectTypeLabel(table) {
  if (table?.type === 'materialized_view') return 'Materialized view'
  if (table?.type === 'view') return 'View'
  return 'Table'
}

function mentionDisplay(table) {
  return table?.databaseId ? mentionTableLabel(table) : table?.name
}

function ObjectTypeIcon({ table }) {
  const isMaterialized = table?.type === 'materialized_view'
  const isView = table?.type === 'view' || isMaterialized
  const label = objectTypeLabel(table)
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

function ContextMeter({ usage, model }) {
  const contextWindow = getModelContextWindow(model)
  const totalInputTokens = usage?.totalInputTokens || 0
  const fillPct = usage ? Math.min(100, (totalInputTokens / contextWindow) * 100) : 0
  const isWarning = fillPct >= 70
  const isDanger = fillPct >= 85
  const meterColor = isDanger ? '#dc2626' : isWarning ? '#d97706' : 'var(--color-accent)'
  const textColor = isWarning ? meterColor : 'var(--color-text-tertiary)'
  const tooltip = `${totalInputTokens.toLocaleString()} / ${contextWindow.toLocaleString()} context tokens used`

  return (
    <div style={styles.contextMeter} title={tooltip}>
      <div style={styles.contextBar}>
        <div style={{ ...styles.contextBarFill, width: `${fillPct}%`, background: meterColor }} />
      </div>
      <span style={{ ...styles.contextPct, color: textColor }}>{fillPct.toFixed(0)}% context</span>
      {isWarning && (
        <span style={isDanger ? styles.contextBadgeDanger : styles.contextBadgeWarning}>
          {isDanger ? 'Context nearly full' : 'Context filling up'}
        </span>
      )}
    </div>
  )
}

export default function InputArea({
  onSend,
  disabled,
  isStreaming,
  onStop,
  contextMode,
  onContextModeChange,
  model,
  onModelChange,
  usage,
  prefill,
  onClearPrefill,
  tables,
  showAtHint = true,
  commands = [],
  commandPrefill,
  onCommandPrefillConsumed,
  onSaveCommand,
  commandScopeKey,
  draftKey,
  draftText = '',
  onDraftTextChange
}) {
  const text = draftText
  const [atMenu, setAtMenu] = useState({ open: false, query: '', start: -1 })
  const [slashMenu, setSlashMenu] = useState({ open: false, query: '' })
  const [menuIdx, setMenuIdx] = useState(0)
  const [expandedCommandId, setExpandedCommandId] = useState(null)
  const [contextHelpOpen, setContextHelpOpen] = useState(false)
  const ref = useRef(null)

  function setDraftText(value) {
    onDraftTextChange?.(value)
  }

  const filteredTables = atMenu.open
    ? (tables || []).filter(t => {
        const query = atMenu.query.toLowerCase()
        const haystack = [
          t.name,
          mentionTableLabel(t),
          t.schema,
          t.databaseName,
          t.databaseMentionAlias,
          t.databaseId
        ].filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(query)
      }).slice(0, 8)
    : []
  const filteredCommands = slashMenu.open
    ? commands.filter(command => {
        const query = slashMenu.query.toLowerCase()
        const preview = String(command.prompt || '').replace(/\s+/g, ' ')
        return [command.name, command.description, preview].filter(Boolean).join(' ').toLowerCase().includes(query)
      }).slice(0, 8)
    : []
  const showTableHint = showAtHint && (tables || []).length > 0
  const mentionIssues = expandedCommandId ? findMentionIssues(text, tables || []) : []

  useEffect(() => {
    if (!prefill) return
    const val = `Referring to this query:\n\`\`\`sql\n${prefill}\n\`\`\`\n\n`
    setDraftText(val)
    setExpandedCommandId(null)
    setAtMenu({ open: false, query: '', start: -1 })
    setSlashMenu({ open: false, query: '' })
    if (ref.current) {
      ref.current.style.height = 'auto'
      ref.current.style.height = Math.min(ref.current.scrollHeight, 120) + 'px'
      ref.current.focus()
      ref.current.setSelectionRange(val.length, val.length)
    }
    onClearPrefill?.()
  }, [prefill])

  useEffect(() => {
    if (!commandPrefill?.nonce) return
    const shouldReplace = !text.trim() || window.confirm('Replace your current draft with this command?')
    if (shouldReplace) expandCommand(commandPrefill)
    onCommandPrefillConsumed?.(commandPrefill.nonce)
  }, [commandPrefill?.nonce])

  useEffect(() => {
    setExpandedCommandId(null)
    setAtMenu({ open: false, query: '', start: -1 })
    setSlashMenu({ open: false, query: '' })
  }, [commandScopeKey])

  useEffect(() => {
    setExpandedCommandId(null)
    setAtMenu({ open: false, query: '', start: -1 })
    setSlashMenu({ open: false, query: '' })
    setTimeout(() => {
      if (!ref.current) return
      ref.current.style.height = 'auto'
      ref.current.style.height = Math.min(ref.current.scrollHeight, 120) + 'px'
    }, 0)
  }, [draftKey])

  useEffect(() => {
    setMenuIdx(0)
  }, [atMenu.open, atMenu.query, slashMenu.open, slashMenu.query, filteredTables.length, filteredCommands.length])

  function resizeAndFocus(value) {
    setTimeout(() => {
      if (!ref.current) return
      ref.current.style.height = 'auto'
      ref.current.style.height = Math.min(ref.current.scrollHeight, 120) + 'px'
      ref.current.focus()
      ref.current.setSelectionRange(value.length, value.length)
    }, 0)
  }

  function expandCommand(command) {
    const value = String(command.prompt || '')
    setDraftText(value)
    setExpandedCommandId(command.commandId || command.id || null)
    setAtMenu({ open: false, query: '', start: -1 })
    setSlashMenu({ open: false, query: '' })
    resizeAndFocus(value)
  }

  function submit() {
    const val = text.trim()
    if (!val || disabled) return
    onSend(val)
    setDraftText('')
    setExpandedCommandId(null)
    setAtMenu({ open: false, query: '', start: -1 })
    setSlashMenu({ open: false, query: '' })
    if (ref.current) ref.current.style.height = 'auto'
  }

  function selectTable(table) {
    const cursor = ref.current?.selectionStart ?? text.length
    const before = text.slice(0, atMenu.start)
    const after = text.slice(cursor)
    const inserted = `@${mentionToken(table, tables)} `
    const newText = before + inserted + after
    setDraftText(newText)
    setAtMenu({ open: false, query: '', start: -1 })
    setTimeout(() => {
      if (ref.current) {
        const newPos = atMenu.start + inserted.length
        ref.current.selectionStart = newPos
        ref.current.selectionEnd = newPos
        ref.current.focus()
        ref.current.style.height = 'auto'
        ref.current.style.height = Math.min(ref.current.scrollHeight, 120) + 'px'
      }
    }, 0)
  }

  function handleKey(e) {
    const activeItems = slashMenu.open ? filteredCommands : filteredTables
    if (atMenu.open || slashMenu.open) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setAtMenu({ open: false, query: '', start: -1 })
        setSlashMenu({ open: false, query: '' })
        return
      }
      if (activeItems.length === 0 && (e.key === 'Enter' || e.key === 'Tab')) {
        e.preventDefault()
        return
      }
    }
    if ((atMenu.open || slashMenu.open) && activeItems.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMenuIdx(i => Math.min(i + 1, activeItems.length - 1)); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMenuIdx(i => Math.max(i - 1, 0)); return }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        if (slashMenu.open) expandCommand(filteredCommands[menuIdx])
        else selectTable(filteredTables[menuIdx])
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  function handleInput(e) {
    const val = e.target.value
    setDraftText(val)
    const commandStillExpanded = Boolean(expandedCommandId && val !== '/')
    if (!val || val === '/') setExpandedCommandId(null)
    const el = ref.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 120) + 'px'
    }
    const slashMatch = val.trim().match(/^\/([a-zA-Z0-9_-]*)$/)
    if (slashMatch && commands.length > 0 && !commandStillExpanded) {
      setSlashMenu({ open: true, query: slashMatch[1] })
      setAtMenu({ open: false, query: '', start: -1 })
      return
    }
    setSlashMenu({ open: false, query: '' })
    const cursor = e.target.selectionStart
    const before = val.slice(0, cursor)
    const match = before.match(/@([\w.-]*)$/)
    if (match && (tables || []).length > 0) {
      setAtMenu({ open: true, query: match[1], start: cursor - match[0].length })
    } else {
      setAtMenu({ open: false, query: '', start: -1 })
    }
  }

  return (
    <div style={styles.root}>
      {atMenu.open && filteredTables.length > 0 && (
        <div style={styles.atMenu}>
          <div style={styles.atMenuHeader}>Tables & Views</div>
          {filteredTables.map((table, i) => (
            <button
              key={`${table.databaseId || 'single'}.${table.schema}.${table.name}`}
              style={{ ...styles.atItem, ...(i === menuIdx ? styles.atItemActive : {}) }}
              onMouseDown={(e) => { e.preventDefault(); selectTable(table) }}
              onMouseEnter={() => setMenuIdx(i)}
            >
              <ObjectTypeIcon table={table} />
              <span style={styles.atItemName}>@{mentionDisplay(table)}</span>
              {table.databaseName && (
                <span style={styles.atItemDatabase}>{table.databaseName}</span>
              )}
              {table.schema !== 'public' && (
                <span style={styles.atItemSchema}>{table.schema}</span>
              )}
              <span style={styles.atItemCols}>{objectTypeLabel(table)} · {table.columns?.length ?? 0} cols</span>
            </button>
          ))}
        </div>
      )}
      {slashMenu.open && (
        <div style={styles.atMenu}>
          <div style={styles.atMenuHeader}>Commands</div>
          {filteredCommands.length === 0 ? (
            <div style={styles.menuEmpty}>No matching commands</div>
          ) : filteredCommands.map((command, i) => (
            <button
              key={command.id}
              style={{ ...styles.commandItem, ...(i === menuIdx ? styles.atItemActive : {}) }}
              onMouseDown={event => { event.preventDefault(); expandCommand(command) }}
              onMouseEnter={() => setMenuIdx(i)}
            >
              <span style={styles.commandName}>/{command.name}</span>
              <span style={styles.commandDescription}>{command.description || String(command.prompt || '').replace(/\s+/g, ' ').trim()}</span>
            </button>
          ))}
        </div>
      )}
      {mentionIssues.length > 0 && (
        <div style={styles.referenceWarning}>
          Check command references: {mentionIssues.map(issue => `@${issue.token} (${issue.type})`).join(', ')}. You can edit or send this prompt.
        </div>
      )}
      <div style={styles.wrap}>
        <textarea
          ref={ref}
          rows={1}
          style={styles.textarea}
          placeholder={disabled ? 'Waiting for response…' : 'Ask anything… type @ for data or / for commands'}
          value={text}
          onChange={handleInput}
          onKeyDown={handleKey}
          disabled={disabled}
        />
        {isStreaming && onStop ? (
          <button style={{ ...styles.sendBtn, background: 'var(--color-text-tertiary)' }} onClick={onStop}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="white">
              <rect x="1" y="1" width="8" height="8" rx="1.5"/>
            </svg>
          </button>
        ) : (
          <button style={{ ...styles.sendBtn, opacity: disabled || !text.trim() ? 0.4 : 1 }} onClick={submit} disabled={disabled || !text.trim()}>
            <svg width="13" height="13" viewBox="0 0 12 12" fill="white">
              <path d="M1 11L11 6 1 1v3.5l7 1.5-7 1.5z"/>
            </svg>
          </button>
        )}
      </div>
      <div style={styles.footer}>
        {(showTableHint || onSaveCommand) && (
          <div style={styles.atHintPill}>{showTableHint ? '@ tables or views · / commands' : '/ commands'}</div>
        )}
        {onSaveCommand && (
          <button
            type="button"
            style={{ ...styles.saveCommandBtn, ...(!text.trim() || disabled ? styles.saveCommandBtnDisabled : {}) }}
            onClick={() => onSaveCommand(text)}
            disabled={!text.trim() || disabled}
          >
            Save as Command
          </button>
        )}
        <div style={styles.modelGroup}>
          <span style={styles.controlLabel}>Model</span>
          <ModelPicker
            style={styles.modelSelect}
            value={model}
            onChange={onModelChange}
            disabled={disabled}
          />
        </div>
        <div style={styles.contextControls}>
          <span style={styles.controlLabel}>Context detail</span>
          <span
            style={styles.helpIconWrap}
            onMouseEnter={() => setContextHelpOpen(true)}
            onMouseLeave={() => setContextHelpOpen(false)}
          >
            <button
              type="button"
              style={styles.helpIcon}
              aria-label="Explain context detail modes"
              aria-expanded={contextHelpOpen}
              onFocus={() => setContextHelpOpen(true)}
              onBlur={() => setContextHelpOpen(false)}
              onClick={() => setContextHelpOpen(true)}
              onKeyDown={event => {
                if (event.key === 'Escape') setContextHelpOpen(false)
              }}
            >
              ?
            </button>
            {contextHelpOpen && (
              <span role="tooltip" style={styles.contextHelpTooltip}>
                <strong>Balanced</strong> uses a small result sample. <strong>Detailed</strong> uses a larger sample. <strong>Full</strong> sends the complete current result to the AI.
              </span>
            )}
          </span>
          <div style={styles.contextToggle}>
            {CONTEXT_MODES.map(mode => (
              <button
                key={mode.value}
                style={{ ...styles.contextBtn, ...(contextMode === mode.value ? styles.contextBtnActive : {}) }}
                title={mode.title}
                onClick={() => onContextModeChange(mode.value)}
                disabled={disabled}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <ContextMeter usage={usage} model={model} />
          {contextMode === 'full' && (
            <div style={styles.fullWarning}>Full sends complete current query results to AI.</div>
          )}
        </div>
      </div>
    </div>
  )
}

const styles = {
  root: {
    padding: '10px 16px 14px',
    borderTop: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-primary)',
    position: 'relative'
  },
  atMenu: {
    position: 'absolute',
    bottom: 'calc(100% - 6px)',
    left: 16,
    right: 16,
    background: 'var(--color-background-primary)',
    border: '1px solid var(--color-border-secondary)',
    borderTop: '1px solid var(--color-glass-border-top)',
    borderRadius: 'var(--border-radius-lg)',
    boxShadow: 'var(--shadow-float)',
    overflow: 'hidden',
    zIndex: 100,
    maxHeight: 240,
    overflowY: 'auto'
  },
  atMenuHeader: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    padding: '8px 12px 4px',
    letterSpacing: '0.05em',
    textTransform: 'uppercase'
  },
  atItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    padding: '7px 12px',
    border: 'none',
    background: 'none',
    textAlign: 'left',
    cursor: 'pointer',
    color: 'var(--color-text-primary)',
    fontSize: 'var(--chat-fs-table)',
    fontFamily: 'inherit'
  },
  atItemActive: {
    background: 'var(--color-accent-light)'
  },
  commandItem: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 3, width: '100%', padding: '8px 12px', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' },
  commandName: { color: 'var(--color-accent)', fontSize: 'var(--chat-fs-table)', fontWeight: 650 },
  commandDescription: { color: 'var(--color-text-tertiary)', fontSize: 'var(--chat-fs-caption)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  menuEmpty: { padding: '10px 12px 12px', color: 'var(--color-text-tertiary)', fontSize: 'var(--chat-fs-caption)' },
  referenceWarning: { marginBottom: 7, padding: '7px 9px', color: '#92400e', background: '#fef3c7', border: '0.5px solid #f59e0b', borderRadius: 'var(--border-radius-md)', fontSize: 'var(--chat-fs-caption)', lineHeight: 1.4 },
  objectIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    width: 20,
    height: 18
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
  atItemName: {
    fontWeight: 500,
    color: 'var(--color-accent)',
    flex: 1
  },
  atItemSchema: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-tertiary)',
    background: 'var(--color-background-secondary)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 20,
    padding: '1px 6px',
    flexShrink: 0
  },
  atItemDatabase: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-secondary)',
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 20,
    padding: '1px 6px',
    flexShrink: 0,
    maxWidth: 140,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  atItemCols: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-text-tertiary)',
    flexShrink: 0
  },
  wrap: {
    display: 'flex', alignItems: 'flex-end', gap: 10,
    background: 'var(--color-background-primary)',
    border: '1px solid var(--color-border-secondary)',
    borderTop: '1px solid var(--color-glass-border-top)',
    borderRadius: 16, padding: '9px 12px',
    boxShadow: 'var(--shadow-island-sm)'
  },
  textarea: {
    flex: 1, background: 'none', border: 'none', outline: 'none',
    resize: 'none', fontSize: 'var(--chat-font-size)', color: 'var(--color-text-primary)',
    lineHeight: 1.5, fontFamily: 'inherit',
    maxHeight: 120, minHeight: 20
  },
  sendBtn: {
    width: 30, height: 30, borderRadius: 10,
    background: 'var(--color-accent)',
    border: 'none', display: 'flex',
    alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer', flexShrink: 0,
    boxShadow: '0 2px 6px rgba(37,99,235,0.3)'
  },
  footer: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 7, flexWrap: 'wrap' },
  atHintPill: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 20,
    background: 'var(--color-background-secondary)',
    padding: '3px 8px',
    whiteSpace: 'nowrap'
  },
  saveCommandBtn: { border: '0.5px solid var(--color-border-tertiary)', borderRadius: 20, background: 'var(--color-background-secondary)', color: 'var(--color-accent)', padding: '3px 8px', fontSize: 'var(--chat-fs-caption)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },
  saveCommandBtnDisabled: { opacity: 0.45, cursor: 'default' },
  modelGroup: { display: 'flex', alignItems: 'center', gap: 8 },
  modelSelect: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    padding: '3px 6px',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 20,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    outline: 'none'
  },
  contextControls: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  controlLabel: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    whiteSpace: 'nowrap'
  },
  helpIconWrap: {
    position: 'relative',
    display: 'inline-flex',
    flexShrink: 0
  },
  helpIcon: {
    width: 16,
    height: 16,
    padding: 0,
    borderRadius: '50%',
    border: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-tertiary)',
    background: 'var(--color-background-secondary)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 700,
    cursor: 'help',
    fontFamily: 'inherit'
  },
  contextHelpTooltip: {
    position: 'absolute',
    left: '50%',
    bottom: 'calc(100% + 8px)',
    transform: 'translateX(-50%)',
    width: 280,
    padding: '8px 10px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 8,
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    boxShadow: 'var(--shadow-lg)',
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 400,
    lineHeight: 1.45,
    zIndex: 200,
    pointerEvents: 'none'
  },
  contextToggle: {
    display: 'flex',
    borderRadius: 20,
    overflow: 'hidden',
    border: '0.5px solid var(--color-border-tertiary)',
    flexShrink: 0
  },
  contextBtn: {
    fontSize: 'var(--chat-fs-caption)',
    padding: '3px 8px',
    border: 'none',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  contextBtnActive: {
    background: 'var(--color-accent)',
    color: 'white'
  },
  contextMeter: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap'
  },
  contextBar: {
    width: 100,
    height: 4,
    borderRadius: 2,
    background: 'var(--color-background-secondary)',
    border: '0.5px solid var(--color-border-tertiary)',
    overflow: 'hidden'
  },
  contextBarFill: {
    height: '100%',
    borderRadius: 2,
    transition: 'width 160ms ease, background 160ms ease'
  },
  contextPct: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: 'var(--color-text-tertiary)',
    whiteSpace: 'nowrap'
  },
  contextBadgeWarning: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: '#92400e',
    background: '#fef3c7',
    border: '0.5px solid #f59e0b',
    borderRadius: 20,
    padding: '3px 8px',
    whiteSpace: 'nowrap'
  },
  contextBadgeDanger: {
    fontSize: 'var(--chat-fs-caption)',
    fontWeight: 600,
    color: '#991b1b',
    background: '#fee2e2',
    border: '0.5px solid #ef4444',
    borderRadius: 20,
    padding: '3px 8px',
    whiteSpace: 'nowrap'
  },
  fullWarning: {
    fontSize: 'var(--chat-fs-caption)',
    color: 'var(--color-error-text)',
    background: 'var(--color-error-bg)',
    border: '0.5px solid var(--color-error-border)',
    borderRadius: 20,
    padding: '3px 8px'
  }
}
