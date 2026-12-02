import { useCallback, useEffect, useRef, useState } from 'react'
import { buildChartLookup } from '../../../shared/chartReferences.mjs'
import MessageBubble, { ActivityStrip, StreamingBubble } from './MessageBubble'

function SlowQueryNotice({ onRetry, label = 'query' }) {
  return (
    <div style={styles.slowQueryNotice}>
      <span style={styles.slowQueryText}>
        This {label} is taking a while - you can wait, or let the agent try a faster approach.
      </span>
      <button style={styles.slowQueryBtn} onClick={onRetry}>
        Try a faster approach
      </button>
    </div>
  )
}

function GuidedEducationModal({ onClose }) {
  const [remaining, setRemaining] = useState(3)
  const canClose = remaining <= 0

  useEffect(() => {
    if (remaining <= 0) return undefined
    const timer = setTimeout(() => {
      setRemaining(value => Math.max(0, value - 1))
    }, 1000)
    return () => clearTimeout(timer)
  }, [remaining])

  return (
    <div style={styles.educationOverlay}>
      <div style={styles.educationModal} role="dialog" aria-modal="true" aria-labelledby="guided-education-title">
        <div style={styles.educationHeader}>
          <h2 id="guided-education-title" style={styles.educationTitle}>Get better answers from QueryLogik</h2>
          {canClose ? (
            <button
              type="button"
              style={styles.educationClose}
              onClick={onClose}
              aria-label="Close"
              title="Close"
            >
              X
            </button>
          ) : (
            <div style={styles.educationCountdown} aria-label={`Close available in ${remaining} seconds`}>
              {remaining}
            </div>
          )}
        </div>
        <ul style={styles.educationList}>
          <li>Tag tables or views with @ when your database has many data objects.</li>
          <li>Add Data Rules for business logic the AI should always know. Simply tell the agent what rules to add to the Data Rules, and it will do it for you.</li>
          <li>AI can make mistakes. Review the SQL queries it runs to ensure accurate data.</li>
        </ul>
      </div>
    </div>
  )
}

export default function ChatArea({
  messages,
  collapseSqlQueries = false,
  streamingBlocks,
  isStreaming,
  streamingPhase,
  streamingStep,
  streamingStartTime,
  onReferenceInChat,
  onSaveSql,
  onOpenInSql,
  onCheckSql,
  sqlCheckDisabled,
  slowQueryWarning,
  onSlowQueryRetry,
  slowQueryLabel,
  onOpenReport,
  showGuidedEducation,
  onDismissGuidedEducation,
  activeSessionId,
  scopeKey,
  pins,
  onTogglePin,
  resultNavigation
}) {
  const chartLookup = buildChartLookup(messages, streamingBlocks)
  const scrollRef = useRef(null)
  const contentRef = useRef(null)
  const bottomRef = useRef(null)
  const isFollowingRef = useRef(true)
  const isSmoothScrollingRef = useRef(false)
  const previousMessageCountRef = useRef(messages.length)
  const previousSessionIdRef = useRef(activeSessionId)
  const [showJumpToBottom, setShowJumpToBottom] = useState(false)
  const [highlightedBlockId, setHighlightedBlockId] = useState(null)
  const highlightTimerRef = useRef(null)
  const pinnedBlockIds = new Set((pins || []).map(pin => pin.blockId))

  const setFollowing = useCallback((isFollowing) => {
    isFollowingRef.current = isFollowing
    setShowJumpToBottom(!isFollowing)
  }, [])

  const scrollToBottom = useCallback((behavior = 'auto') => {
    const scrollElement = scrollRef.current
    if (!scrollElement) return
    scrollElement.scrollTo({ top: scrollElement.scrollHeight, behavior })
  }, [])

  useEffect(() => {
    if (previousSessionIdRef.current === activeSessionId) return
    previousSessionIdRef.current = activeSessionId
    previousMessageCountRef.current = messages.length
    isSmoothScrollingRef.current = false
    setFollowing(true)
    requestAnimationFrame(() => scrollToBottom())
  }, [activeSessionId, messages.length, scrollToBottom, setFollowing])

  useEffect(() => {
    const blockId = resultNavigation?.blockId
    if (!blockId) return
    const target = document.getElementById(`result-${blockId}`)
    if (!target) return
    isSmoothScrollingRef.current = false
    setFollowing(false)
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightedBlockId(blockId)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedBlockId(null), 1800)
  }, [resultNavigation, setFollowing])

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
  }, [])

  useEffect(() => {
    const previousMessageCount = previousMessageCountRef.current
    previousMessageCountRef.current = messages.length
    const hasNewUserMessage = messages.length > previousMessageCount && messages[messages.length - 1]?.role === 'user'

    if (hasNewUserMessage) {
      isSmoothScrollingRef.current = false
      setFollowing(true)
      scrollToBottom()
    } else if (isFollowingRef.current) {
      scrollToBottom()
    }
  }, [messages, streamingBlocks, scrollToBottom, setFollowing])

  useEffect(() => {
    const contentElement = contentRef.current
    if (!contentElement || typeof ResizeObserver === 'undefined') return undefined

    const observer = new ResizeObserver(() => {
      if (isFollowingRef.current) scrollToBottom()
    })
    observer.observe(contentElement)
    return () => observer.disconnect()
  }, [scrollToBottom])

  const handleScroll = useCallback(() => {
    const scrollElement = scrollRef.current
    if (!scrollElement) return
    const distanceFromBottom = scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight

    if (isSmoothScrollingRef.current) {
      if (distanceFromBottom <= 48) {
        isSmoothScrollingRef.current = false
        setFollowing(true)
      }
      return
    }

    if (isFollowingRef.current && distanceFromBottom > 160) {
      setFollowing(false)
    } else if (!isFollowingRef.current && distanceFromBottom <= 48) {
      setFollowing(true)
    }
  }, [setFollowing])

  const handleJumpToBottom = useCallback(() => {
    isSmoothScrollingRef.current = true
    setFollowing(true)
    scrollToBottom('smooth')
  }, [scrollToBottom, setFollowing])

  const cancelSmoothScroll = useCallback(() => {
    isSmoothScrollingRef.current = false
  }, [])

  return (
    <div style={styles.areaShell}>
      <div
        ref={scrollRef}
        style={styles.area}
        onScroll={handleScroll}
        onWheel={cancelSmoothScroll}
        onTouchMove={cancelSmoothScroll}
      >
        <div ref={contentRef} style={styles.content}>
          {showGuidedEducation && (
            <GuidedEducationModal onClose={onDismissGuidedEducation} />
          )}

          {messages.length === 0 && !isStreaming && (
            <div style={styles.empty}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="1.2">
                <ellipse cx="12" cy="12" rx="10" ry="7"/>
                <path d="M12 19v3M8 22h8" strokeLinecap="round"/>
              </svg>
              <p style={styles.emptyText}>Ask a question about your data to get started.</p>
            </div>
          )}

          {messages.map((msg, i) => (
            <MessageBubble collapseSqlQueries={collapseSqlQueries} chartLookup={chartLookup} key={msg.id || `${msg.role}-${i}`} message={msg} onReferenceInChat={onReferenceInChat} onSaveSql={onSaveSql} onOpenInSql={onOpenInSql} onCheckSql={onCheckSql} sqlCheckDisabled={sqlCheckDisabled} onOpenReport={onOpenReport} sessionId={activeSessionId} scopeKey={scopeKey} pinnedBlockIds={pinnedBlockIds} onTogglePin={onTogglePin} highlightedBlockId={highlightedBlockId} />
          ))}

          {isStreaming && (
            <>
              <StreamingBubble
                blocks={streamingBlocks}
                collapseSqlQueries={collapseSqlQueries}
                chartLookup={chartLookup}
                isThinking={streamingBlocks.length === 0}
                onReferenceInChat={onReferenceInChat}
                onSaveSql={onSaveSql}
                onOpenInSql={onOpenInSql} onCheckSql={onCheckSql} sqlCheckDisabled={sqlCheckDisabled}
                onOpenReport={onOpenReport}
                sessionId={activeSessionId}
                scopeKey={scopeKey}
              />
              <div style={styles.stickyActivity}>
                <ActivityStrip phase={streamingPhase} step={streamingStep} startTime={streamingStartTime} />
              </div>
              {slowQueryWarning && <SlowQueryNotice onRetry={onSlowQueryRetry} label={slowQueryLabel} />}
            </>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {showJumpToBottom && (
        <button
          type="button"
          className="titlebar-no-drag"
          style={styles.jumpToBottom}
          onClick={handleJumpToBottom}
          aria-label="Scroll to latest message"
          title="Scroll to latest message"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M3.5 6.25 8 10.75l4.5-4.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
      )}
    </div>
  )
}

const styles = {
  areaShell: {
    flex: 1,
    minHeight: 0,
    position: 'relative'
  },
  area: {
    height: '100%',
    overflowY: 'auto',
    padding: '18px 22px',
    boxSizing: 'border-box'
  },
  content: {
    minHeight: '100%',
    display: 'flex', flexDirection: 'column', gap: 16,
    position: 'relative'
  },
  jumpToBottom: {
    position: 'absolute',
    right: 18,
    bottom: 12,
    zIndex: 4,
    width: 36,
    height: 36,
    padding: 0,
    borderRadius: '50%',
    border: '0.5px solid var(--color-border-secondary)',
    background: 'color-mix(in srgb, var(--color-background-primary) 78%, transparent)',
    color: 'var(--color-text-secondary)',
    boxShadow: 'var(--shadow-island-sm)',
    backdropFilter: 'blur(10px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  empty: {
    flex: 1, display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center',
    gap: 12, paddingTop: 60
  },
  emptyText: { fontSize: 'var(--chat-font-size)', color: 'var(--color-text-tertiary)', textAlign: 'center' },
  stickyActivity: {
    position: 'sticky',
    bottom: 8,
    zIndex: 2,
    alignSelf: 'flex-start',
    marginLeft: 36,
    padding: '0 10px',
    borderRadius: 'var(--border-radius-md)',
    background: 'color-mix(in srgb, var(--color-background-primary) 92%, transparent)',
    border: '0.5px solid var(--color-border-tertiary)',
    boxShadow: 'var(--shadow-island-sm)',
    backdropFilter: 'blur(12px)'
  },
  slowQueryNotice: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '8px 12px',
    marginLeft: 36,
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-accent-light)',
    border: '0.5px solid var(--color-accent-border)',
    fontSize: 'var(--chat-fs-table)',
    color: 'var(--color-text-secondary)'
  },
  slowQueryText: { flex: 1 },
  slowQueryBtn: {
    flexShrink: 0,
    padding: '4px 11px',
    borderRadius: 'var(--border-radius-sm)',
    border: '0.5px solid var(--color-accent-border)',
    background: 'var(--color-accent)',
    color: 'white',
    fontSize: 'var(--chat-fs-meta)',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  educationOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    background: 'color-mix(in srgb, var(--color-background-primary) 58%, transparent)',
    backdropFilter: 'blur(6px)'
  },
  educationModal: {
    width: 'min(460px, 100%)',
    borderRadius: 'var(--border-radius-lg)',
    border: '0.5px solid var(--color-border-secondary)',
    borderTop: '1px solid var(--color-glass-border-top)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    padding: '18px 18px 16px'
  },
  educationHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16
  },
  educationTitle: {
    margin: 0,
    fontSize: 'calc(var(--chat-font-size) + 4px)',
    lineHeight: 1.25,
    color: 'var(--color-text-primary)'
  },
  educationClose: {
    width: 28,
    height: 28,
    flexShrink: 0,
    borderRadius: '50%',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontSize: 16,
    lineHeight: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  educationCountdown: {
    width: 28,
    height: 28,
    flexShrink: 0,
    borderRadius: '50%',
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    fontSize: 'calc(var(--chat-fs-caption) + 2px)',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  educationList: {
    margin: '14px 0 0',
    paddingLeft: 20,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    color: 'var(--color-text-secondary)',
    fontSize: 'calc(var(--chat-font-size) + 2px)',
    lineHeight: 1.45
  }
}
