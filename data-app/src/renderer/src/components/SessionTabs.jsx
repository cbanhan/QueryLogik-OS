import { useEffect, useRef, useState } from 'react'

function isPinned(session) {
  return Number.isFinite(session?.pinnedAt)
}

function PinIcon({ filled }) {
  return (
    <svg width="11" height="11" viewBox="0 0 14 14" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.2 2.1h5.6l-.9 3.2 1.7 1.9v1H3.4v-1l1.7-1.9-.9-3.2z" />
      <path d="M7 8.2v3.7" />
    </svg>
  )
}

export default function SessionTabs({ sessions, activeId, onSelect, onNew, onDelete, onCopyToGroup, onDuplicate, onRename, onReorder, onTogglePin, isSessionBusy }) {
  const [draggedId, setDraggedId] = useState(null)
  const [dropTargetId, setDropTargetId] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [savingId, setSavingId] = useState(null)
  const titleInputRef = useRef(null)
  const ignoreRenameBlurRef = useRef(false)
  const pinnedCount = sessions.filter(isPinned).length

  useEffect(() => {
    if (!editingId) return
    titleInputRef.current?.focus()
    titleInputRef.current?.select()
  }, [editingId])

  function beginRename(session) {
    ignoreRenameBlurRef.current = false
    setEditingId(session.id)
    setDraftTitle(session.title || '')
  }

  function cancelRename() {
    ignoreRenameBlurRef.current = true
    setEditingId(null)
    setDraftTitle('')
  }

  async function commitRename(session) {
    if (savingId === session.id) return
    const nextTitle = draftTitle.trim()
    if (!nextTitle) {
      cancelRename()
      return
    }
    setSavingId(session.id)
    try {
      const saved = await onRename?.(session.id, nextTitle)
      if (saved !== false) cancelRename()
    } finally {
      setSavingId(null)
    }
  }

  function handleDragStart(e, session) {
    setDraggedId(session.id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', session.id)
  }

  function handleDragOver(e, target) {
    const dragged = sessions.find(session => session.id === draggedId)
    if (!dragged || isPinned(dragged) !== isPinned(target)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropTargetId(target.id)
  }

  function handleDrop(e, target) {
    e.preventDefault()
    const dragged = sessions.find(session => session.id === draggedId)
    const partitionPinned = isPinned(target)
    if (!dragged || isPinned(dragged) !== partitionPinned || dragged.id === target.id) {
      finishDrag()
      return
    }

    const partitionIds = sessions.filter(session => isPinned(session) === partitionPinned).map(session => session.id)
    const from = partitionIds.indexOf(dragged.id)
    const to = partitionIds.indexOf(target.id)
    partitionIds.splice(from, 1)
    partitionIds.splice(to, 0, dragged.id)
    onReorder?.(partitionIds, partitionPinned)
    finishDrag()
  }

  function finishDrag() {
    setDraggedId(null)
    setDropTargetId(null)
  }

  return (
    <div style={styles.tabsBar} className="titlebar-no-drag">
      <button style={styles.newTab} onClick={onNew} title="New session">
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M7 2v10M2 7h10" strokeLinecap="round"/>
        </svg>
      </button>
      <div style={styles.tabsScroll} role="tablist" aria-label="Chat sessions">
        {sessions.map((session, index) => {
          const active = session.id === activeId
          const pinned = isPinned(session)
          const startsUnpinnedPartition = !pinned && index > 0 && isPinned(sessions[index - 1])
          return (
            <div
              key={session.id}
              draggable={editingId !== session.id}
              role="tab"
              tabIndex={0}
              aria-selected={active}
              style={{
                ...styles.tab,
                ...(active ? styles.tabActive : {}),
                ...(pinned ? styles.tabPinned : {}),
                ...(startsUnpinnedPartition ? styles.partitionStart : {}),
                ...(draggedId === session.id ? styles.tabDragging : {}),
                ...(dropTargetId === session.id ? styles.tabDropTarget : {})
              }}
              onClick={() => onSelect(session.id)}
              onKeyDown={e => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(session.id)
                } else if (e.key === 'F2') {
                  e.preventDefault()
                  beginRename(session)
                }
              }}
              onDragStart={e => handleDragStart(e, session)}
              onDragOver={e => handleDragOver(e, session)}
              onDragLeave={() => setDropTargetId(current => current === session.id ? null : current)}
              onDrop={e => handleDrop(e, session)}
              onDragEnd={finishDrag}
              title={`${session.title} — drag to reorder, double-click to rename`}
            >
              {editingId === session.id ? (
                <input
                  ref={titleInputRef}
                  value={draftTitle}
                  maxLength={80}
                  style={styles.titleInput}
                  aria-label={`Rename ${session.title}`}
                  disabled={savingId === session.id}
                  onChange={e => setDraftTitle(e.target.value)}
                  onClick={e => e.stopPropagation()}
                  onDoubleClick={e => e.stopPropagation()}
                  onBlur={() => {
                    if (ignoreRenameBlurRef.current) {
                      ignoreRenameBlurRef.current = false
                      return
                    }
                    commitRename(session)
                  }}
                  onKeyDown={e => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      e.currentTarget.blur()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      cancelRename()
                    }
                  }}
                />
              ) : (
                <span
                  style={{ ...styles.tabTitle, ...(active ? styles.tabTitleActive : {}) }}
                  onDoubleClick={e => {
                    e.stopPropagation()
                    beginRename(session)
                  }}
                >
                  {session.title}
                </span>
              )}
              {onTogglePin && (
                <button
                  type="button"
                  style={{ ...styles.actionBtn, ...(pinned ? styles.pinBtnActive : {}) }}
                  onClick={e => {
                    e.stopPropagation()
                    onTogglePin(session.id, !pinned)
                  }}
                  title={pinned ? 'Unpin tab' : pinnedCount >= 3 ? 'Three tabs are already pinned' : 'Pin tab'}
                  aria-label={`${pinned ? 'Unpin' : 'Pin'} ${session.title}`}
                >
                  <PinIcon filled={pinned} />
                </button>
              )}
              {onDuplicate && (
                <button
                  type="button"
                  style={{ ...styles.actionBtn, ...(isSessionBusy?.(session.id) ? styles.actionBtnDisabled : {}) }}
                  disabled={Boolean(isSessionBusy?.(session.id))}
                  onClick={e => {
                    e.stopPropagation()
                    onDuplicate(session.id)
                  }}
                  title={isSessionBusy?.(session.id) ? 'Wait for this chat to finish before duplicating' : 'Duplicate chat'}
                  aria-label={`Duplicate ${session.title}`}
                >
                  <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                    <rect x="4" y="4" width="7" height="7" rx="1" />
                    <path d="M9 4V2.5H2.5V9H4" />
                  </svg>
                </button>
              )}
              {onCopyToGroup && (
                <button
                  type="button"
                  style={styles.actionBtn}
                  onClick={e => {
                    e.stopPropagation()
                    onCopyToGroup(session.id)
                  }}
                  title="Copy chat to group"
                  aria-label="Copy chat to group"
                >
                  <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 3H2v3" />
                    <path d="M2 3l5 5" />
                    <path d="M6 11h5V6" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                style={styles.closeBtn}
                onClick={e => {
                  e.stopPropagation()
                  onDelete(session.id)
                }}
                title="Delete session"
                aria-label="Delete session"
              >
                ×
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const styles = {
  tabsBar: {
    minHeight: 48,
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    display: 'flex',
    alignItems: 'flex-end',
    padding: '5px 10px 4px',
    gap: 6,
    overflow: 'visible',
    flexShrink: 0
  },
  newTab: {
    width: 30,
    height: 30,
    border: '0.5px solid var(--color-border-secondary)',
    borderBottom: 'none',
    borderRadius: '9px 9px 0 0',
    background: 'var(--color-background-primary)',
    color: 'var(--color-accent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  tabsScroll: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'flex-end',
    gap: 4,
    overflowX: 'auto',
    overflowY: 'hidden',
    paddingBottom: 10
  },
  tab: {
    height: 30,
    minWidth: 130,
    maxWidth: 220,
    border: '0.5px solid var(--color-border-tertiary)',
    borderBottom: 'none',
    borderRadius: '9px 9px 0 0',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '0 7px 0 10px',
    cursor: 'grab',
    fontFamily: 'inherit',
    flexShrink: 0,
    transition: 'opacity 120ms ease, border-color 120ms ease'
  },
  tabActive: {
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    borderColor: 'var(--color-border-secondary)'
  },
  tabPinned: {
    minWidth: 116
  },
  partitionStart: {
    marginLeft: 8
  },
  tabDragging: {
    opacity: 0.45,
    cursor: 'grabbing'
  },
  tabDropTarget: {
    borderColor: 'var(--color-accent)'
  },
  tabTitle: {
    minWidth: 0,
    flex: 1,
    fontSize: 12,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    textAlign: 'left'
  },
  tabTitleActive: {
    fontWeight: 500
  },
  titleInput: {
    minWidth: 0,
    width: '100%',
    flex: 1,
    border: '1px solid var(--color-accent)',
    borderRadius: 4,
    outline: 'none',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    fontFamily: 'inherit',
    fontSize: 12,
    padding: '2px 4px'
  },
  closeBtn: {
    width: 16,
    height: 16,
    borderRadius: 6,
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 14,
    lineHeight: '14px',
    flexShrink: 0,
    cursor: 'pointer',
    border: 'none',
    padding: 0,
    background: 'transparent'
  },
  actionBtn: {
    width: 16,
    height: 16,
    borderRadius: 6,
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    cursor: 'pointer',
    border: 'none',
    padding: 0,
    background: 'transparent'
  },
  actionBtnDisabled: {
    opacity: 0.4,
    cursor: 'not-allowed'
  },
  pinBtnActive: {
    color: 'var(--color-accent)'
  }
}
