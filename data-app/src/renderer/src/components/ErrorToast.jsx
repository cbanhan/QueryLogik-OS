import { useEffect, useState } from 'react'

// Keep reporting unavailable until the replacement endpoint is ready.
const ERROR_REPORTING_ENABLED = false

function pad(num) {
  return String(num).padStart(2, '0')
}

function formatLocalTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now())
  if (Number.isNaN(date.getTime())) return formatLocalTimestamp(Date.now())
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('-') + ' ' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join(':')
}

function formatErrorReport(entry) {
  return [
    'QueryLogik Error Report',
    '-----------------------',
    `Time:    ${formatLocalTimestamp(entry.timestamp)}`,
    `Code:    ${entry.code || 'UNKNOWN_ERROR'}`,
    `Message: ${entry.message || 'An unexpected error occurred.'}`
  ].join('\n')
}

export default function ErrorToast({ entry, onDismiss }) {
  const [copyState, setCopyState] = useState('idle')
  const [reportOpen, setReportOpen] = useState(false)
  const [reportText, setReportText] = useState('')
  const [sendState, setSendState] = useState('idle')
  const [sendError, setSendError] = useState('')

  useEffect(() => {
    setCopyState('idle')
    setReportOpen(false)
    setReportText('')
    setSendState('idle')
    setSendError('')
  }, [entry])

  useEffect(() => {
    if (copyState === 'idle') return
    const timer = setTimeout(() => setCopyState('idle'), 1800)
    return () => clearTimeout(timer)
  }, [copyState])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formatErrorReport(entry))
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  function handleOpenReportDialog() {
    setReportText(formatErrorReport(entry))
    setSendState('idle')
    setSendError('')
    setReportOpen(true)
  }

  function handleCloseReportDialog() {
    if (sendState === 'sending') return
    setReportOpen(false)
  }

  async function handleSendReport() {
    if (!ERROR_REPORTING_ENABLED) return
    const message = reportText.trim()
    if (!message) {
      setSendState('failed')
      setSendError('Error report cannot be empty.')
      return
    }

    setSendState('sending')
    setSendError('')

    try {
      const result = await window.api.sendErrorReport({
        message,
        code: entry.code || 'UNKNOWN_ERROR',
        timestamp: entry.timestamp || Date.now()
      })

      if (!result?.ok) {
        setSendState('failed')
        setSendError(result?.error || 'Could not send error report.')
        return
      }

      setSendState('sent')
    } catch (err) {
      setSendState('failed')
      setSendError(err?.message || 'Could not send error report.')
    }
  }

  const buttonText = copyState === 'copied'
    ? 'Copied'
    : copyState === 'failed'
      ? 'Copy failed'
      : 'Copy'

  return (
    <>
      <div style={styles.toast} role="alert" aria-live="assertive" className="titlebar-no-drag">
        <button type="button" style={styles.dismissBtn} onClick={onDismiss} aria-label="Dismiss error">
          x
        </button>
        <div style={styles.header}>Something went wrong</div>
        <div style={styles.body}>{ERROR_REPORTING_ENABLED ? 'Copy the details below or send an editable report.' : 'Copy the error details below.'}</div>
        <div style={styles.message}>{entry.message || 'An unexpected error occurred.'}</div>
        <div style={styles.footer}>
          <span style={styles.code}>{entry.code || 'UNKNOWN_ERROR'}</span>
          <div style={styles.actions}>
            {ERROR_REPORTING_ENABLED && <button type="button" style={styles.secondaryBtn} onClick={handleOpenReportDialog}>
              Send error report
            </button>}
            <button type="button" style={styles.copyBtn} onClick={handleCopy}>
              {buttonText}
            </button>
          </div>
        </div>
      </div>
      {ERROR_REPORTING_ENABLED && reportOpen && (
        <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={handleCloseReportDialog}>
          <div
            style={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="error-report-title"
            onMouseDown={event => event.stopPropagation()}
          >
            <div style={styles.dialogHeader}>
              <div>
                <div id="error-report-title" style={styles.dialogTitle}>Send error report</div>
                <div style={styles.dialogSubtitle}>Review the message before sending.</div>
              </div>
              <button
                type="button"
                style={styles.dialogCloseBtn}
                onClick={handleCloseReportDialog}
                aria-label="Close error report dialog"
                disabled={sendState === 'sending'}
              >
                x
              </button>
            </div>
            <textarea
              style={styles.reportTextarea}
              value={reportText}
              onChange={event => {
                setReportText(event.target.value)
                if (sendState !== 'sending') {
                  setSendState('idle')
                  setSendError('')
                }
              }}
              spellCheck={false}
              disabled={sendState === 'sending' || sendState === 'sent'}
            />
            <div style={styles.reportHint}>
              If you have already reported this issue once, you do not need to send it again.
            </div>
            {sendError && <div style={styles.sendError}>{sendError}</div>}
            {sendState === 'sent' && <div style={styles.sendSuccess}>Error report sent.</div>}
            <div style={styles.dialogActions}>
              <button
                type="button"
                style={styles.dialogCancelBtn}
                onClick={handleCloseReportDialog}
                disabled={sendState === 'sending'}
              >
                {sendState === 'sent' ? 'Close' : 'Cancel'}
              </button>
              <button
                type="button"
                style={{
                  ...styles.dialogSendBtn,
                  ...(sendState === 'sending' || sendState === 'sent' ? styles.dialogSendBtnDisabled : {})
                }}
                onClick={handleSendReport}
                disabled={sendState === 'sending' || sendState === 'sent'}
              >
                {sendState === 'sending' ? 'Sending...' : sendState === 'sent' ? 'Sent' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

const styles = {
  toast: {
    position: 'fixed',
    right: 24,
    bottom: 24,
    width: 360,
    maxWidth: 'calc(100vw - 48px)',
    zIndex: 1000,
    padding: '14px 14px 12px',
    borderRadius: 8,
    border: '1px solid var(--color-error-border)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    boxShadow: 'var(--shadow-float)'
  },
  dismissBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--color-text-tertiary)',
    cursor: 'pointer',
    fontSize: 14,
    lineHeight: 1
  },
  header: {
    paddingRight: 28,
    fontSize: 13,
    fontWeight: 700,
    color: 'var(--color-error-text-dark)',
    marginBottom: 4
  },
  body: {
    paddingRight: 20,
    fontSize: 12,
    lineHeight: 1.45,
    color: 'var(--color-text-secondary)',
    marginBottom: 10
  },
  message: {
    maxHeight: 96,
    overflow: 'auto',
    padding: '8px 9px',
    borderRadius: 6,
    border: '1px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 11,
    lineHeight: 1.45,
    color: 'var(--color-text-primary)',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    marginBottom: 10
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0
  },
  code: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-tertiary)'
  },
  copyBtn: {
    border: '1px solid var(--color-accent-border)',
    borderRadius: 6,
    background: 'var(--color-accent-light)',
    color: 'var(--color-accent)',
    fontSize: 12,
    fontWeight: 600,
    padding: '6px 10px',
    cursor: 'pointer'
  },
  secondaryBtn: {
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 6,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontWeight: 600,
    padding: '6px 10px',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  dialogBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 1100,
    background: 'rgba(15,23,42,0.36)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20
  },
  dialog: {
    width: 520,
    maxWidth: 'calc(100vw - 40px)',
    maxHeight: 'calc(100vh - 40px)',
    padding: 16,
    borderRadius: 8,
    border: '1px solid var(--color-border-secondary)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    display: 'flex',
    flexDirection: 'column',
    gap: 12
  },
  dialogHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12
  },
  dialogTitle: {
    fontSize: 14,
    fontWeight: 700,
    color: 'var(--color-text-primary)',
    marginBottom: 3
  },
  dialogSubtitle: {
    fontSize: 12,
    color: 'var(--color-text-tertiary)',
    lineHeight: 1.4
  },
  dialogCloseBtn: {
    width: 26,
    height: 26,
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--color-text-tertiary)',
    cursor: 'pointer',
    fontSize: 14,
    lineHeight: 1
  },
  reportTextarea: {
    width: '100%',
    minHeight: 220,
    maxHeight: '46vh',
    resize: 'vertical',
    padding: 10,
    borderRadius: 6,
    border: '1px solid var(--color-border-secondary)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 12,
    lineHeight: 1.5,
    outline: 'none'
  },
  reportHint: {
    marginTop: -4,
    padding: '8px 10px',
    borderRadius: 6,
    background: 'rgba(220, 38, 38, 0.5)',
    color: '#fff',
    fontSize: 12,
    fontWeight: 700,
    lineHeight: 1.4
  },
  sendError: {
    padding: '8px 10px',
    borderRadius: 6,
    border: '1px solid var(--color-error-border)',
    background: 'var(--color-error-bg)',
    color: 'var(--color-error-text)',
    fontSize: 12,
    lineHeight: 1.4
  },
  sendSuccess: {
    padding: '8px 10px',
    borderRadius: 6,
    border: '1px solid rgba(22, 163, 74, 0.32)',
    background: 'rgba(22, 163, 74, 0.12)',
    color: '#15803d',
    fontSize: 12,
    lineHeight: 1.4
  },
  dialogActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8
  },
  dialogCancelBtn: {
    border: '1px solid var(--color-border-secondary)',
    borderRadius: 6,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontWeight: 600,
    padding: '7px 12px',
    cursor: 'pointer'
  },
  dialogSendBtn: {
    border: '1px solid var(--color-accent-border)',
    borderRadius: 6,
    background: 'var(--color-accent)',
    color: '#fff',
    fontSize: 12,
    fontWeight: 700,
    padding: '7px 14px',
    cursor: 'pointer'
  },
  dialogSendBtnDisabled: {
    opacity: 0.68,
    cursor: 'default'
  }
}
