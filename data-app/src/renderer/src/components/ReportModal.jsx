import { useEffect, useRef, useState } from 'react'
import ReportPreview from './ReportPreview'

export default function ReportModal({ report, sessionId, scopeKey, onClose, onError, onReportUpdated }) {
  const [exporting, setExporting] = useState(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [draftTitle, setDraftTitle] = useState(report?.title || '')
  const [savingTitle, setSavingTitle] = useState(false)
  const titleInputRef = useRef(null)
  if (!report) return null

  useEffect(() => {
    setDraftTitle(report?.title || '')
    setEditingTitle(false)
  }, [report?.id, report?.title])

  useEffect(() => {
    if (editingTitle) {
      requestAnimationFrame(() => {
        titleInputRef.current?.focus()
        titleInputRef.current?.select()
      })
    }
  }, [editingTitle])

  async function exportReport(format) {
    setExporting(format)
    try {
      const result = await window.api.reportsExport({
        sessionId,
        scopeKey,
        reportId: report.id,
        format
      })
      if (!result?.ok && !result?.canceled) {
        throw new Error(result?.error || 'Could not export report.')
      }
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'REPORT_EXPORT_ERROR',
        message: err.message || 'Could not export report.'
      })
    } finally {
      setExporting(null)
    }
  }

  async function saveTitle() {
    const nextTitle = draftTitle.trim()
    if (!nextTitle) {
      setDraftTitle(report.title || '')
      setEditingTitle(false)
      return
    }
    if (nextTitle === report.title) {
      setEditingTitle(false)
      return
    }
    setSavingTitle(true)
    try {
      const result = await window.api.reportsUpdateTitle(sessionId, scopeKey, report.id, nextTitle)
      if (!result?.ok) throw new Error(result?.error || 'Could not rename report.')
      onReportUpdated?.(result.report, result.metadata)
      setEditingTitle(false)
    } catch (err) {
      onError?.({
        timestamp: Date.now(),
        code: 'REPORT_RENAME_ERROR',
        message: err.message || 'Could not rename report.'
      })
      setDraftTitle(report.title || '')
    } finally {
      setSavingTitle(false)
    }
  }

  function handleTitleKeyDown(event) {
    if (event.key === 'Enter') {
      event.preventDefault()
      saveTitle()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDraftTitle(report.title || '')
      setEditingTitle(false)
    }
  }

  return (
    <div style={styles.overlay} className="titlebar-no-drag">
      <div style={styles.modal} role="dialog" aria-modal="true" aria-labelledby="report-modal-title">
        <div style={styles.header}>
          <div style={styles.titleGroup}>
            {editingTitle ? (
              <input
                ref={titleInputRef}
                id="report-modal-title"
                style={styles.titleInput}
                value={draftTitle}
                onChange={event => setDraftTitle(event.target.value)}
                onBlur={saveTitle}
                onKeyDown={handleTitleKeyDown}
                disabled={savingTitle}
                maxLength={120}
                aria-label="Report title"
              />
            ) : (
              <div style={styles.titleRow}>
                <button
                  type="button"
                  style={styles.titleEditBtn}
                  onClick={() => setEditingTitle(true)}
                  title="Edit title"
                  aria-label="Edit report title"
                >
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7.7 2.3l4 4L5.1 12.9H1.7V9.5z"/>
                    <path d="M9.6 1.2l3.2 3.2"/>
                  </svg>
                </button>
                <button
                  type="button"
                  id="report-modal-title"
                  style={styles.titleButton}
                  onClick={() => setEditingTitle(true)}
                  title="Click to edit title"
                >
                  {report.title || 'Untitled report'}
                </button>
              </div>
            )}
            <div style={styles.meta}>
              Version {report.version || 1}
              {report.updatedAt ? ` · Updated ${new Date(report.updatedAt).toLocaleString()}` : ''}
            </div>
          </div>
          <div style={styles.actions}>
            <button
              type="button"
              style={styles.actionBtn}
              onClick={() => exportReport('pdf')}
              disabled={!!exporting}
              title="Export as PDF"
            >
              {exporting === 'pdf' ? 'Exporting...' : 'PDF'}
            </button>
            <button
              type="button"
              style={styles.actionBtn}
              onClick={() => exportReport('png')}
              disabled={!!exporting}
              title="Export as PNG"
            >
              {exporting === 'png' ? 'Exporting...' : 'PNG'}
            </button>
            <button type="button" style={styles.closeBtn} onClick={onClose} aria-label="Close report" title="Close">
              X
            </button>
          </div>
        </div>
        {report.summary && <div style={styles.summary}>{report.summary}</div>}
        <div style={styles.body}>
          <ReportPreview report={report} />
        </div>
      </div>
    </div>
  )
}

const styles = {
  overlay: {
    position: 'fixed',
    inset: 0,
    WebkitAppRegion: 'no-drag',
    zIndex: 1200,
    background: 'rgba(15, 23, 42, 0.38)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24
  },
  modal: {
    width: 'min(1040px, 96vw)',
    height: 'min(840px, 92vh)',
    WebkitAppRegion: 'no-drag',
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 12,
    boxShadow: 'var(--shadow-float)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden'
  },
  header: {
    minHeight: 62,
    padding: '12px 16px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex',
    alignItems: 'center',
    gap: 14
  },
  titleGroup: {
    flex: 1,
    minWidth: 0
  },
  titleRow: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0
  },
  titleButton: {
    margin: 0,
    fontSize: 16,
    lineHeight: 1.25,
    color: 'var(--color-text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    flex: 1,
    minWidth: 0,
    border: 0,
    background: 'transparent',
    padding: '3px 0',
    textAlign: 'left',
    fontFamily: 'inherit',
    fontWeight: 700,
    cursor: 'text'
  },
  titleEditBtn: {
    width: 26,
    height: 26,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  },
  titleInput: {
    width: '100%',
    height: 28,
    border: '0.5px solid var(--color-accent-border)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    fontFamily: 'inherit',
    fontSize: 16,
    fontWeight: 700,
    padding: '2px 7px',
    outline: 'none'
  },
  meta: {
    marginTop: 4,
    fontSize: 11,
    color: 'var(--color-text-tertiary)'
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0
  },
  actionBtn: {
    height: 28,
    minWidth: 44,
    padding: '0 10px',
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: 'inherit',
    fontSize: 11,
    lineHeight: 1,
    fontWeight: 650,
    cursor: 'pointer',
    WebkitAppRegion: 'no-drag'
  },
  closeBtn: {
    width: 28,
    height: 28,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: 'inherit',
    fontSize: 12,
    lineHeight: 1,
    cursor: 'pointer',
    WebkitAppRegion: 'no-drag'
  },
  summary: {
    padding: '8px 16px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    fontSize: 12,
    color: 'var(--color-text-secondary)',
    background: 'var(--color-background-secondary)'
  },
  body: {
    flex: 1,
    overflow: 'auto',
    background: '#f8fafc'
  }
}
