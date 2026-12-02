import { useEffect, useRef } from 'react'

export default function CommandImportDialog({ preview, busy, error, result, onCancel, onConfirm }) {
  const dialogRef = useRef(null)

  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  useEffect(() => {
    function handleEscape(event) {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [busy, onCancel])

  const readyCount = preview?.readyCount || 0
  const skippedCount = preview?.skippedCount || 0
  const destinationKind = preview?.destination?.kind === 'group' ? 'group' : 'connection'
  const destinationLabel = preview?.destination?.label || 'current connection'

  return (
    <div style={styles.backdrop} className="titlebar-no-drag" onMouseDown={busy ? undefined : onCancel}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-import-title"
        aria-describedby="command-import-destination command-import-summary"
        tabIndex={-1}
        style={styles.dialog}
        onMouseDown={event => event.stopPropagation()}
      >
        <div style={styles.header}>
          <div>
            <div id="command-import-title" style={styles.title}>{result ? 'Commands upload complete' : 'Review Commands upload'}</div>
            <div id="command-import-summary" style={styles.subtitle}>
              {result
                ? `${result.importedCount} imported; ${result.skippedCount} skipped.`
                : `${preview.fileName} · ${readyCount} ready; ${skippedCount} skipped.`}
            </div>
          </div>
          <button type="button" style={styles.close} onClick={onCancel} disabled={busy} aria-label="Close Commands upload">×</button>
        </div>

        <div id="command-import-destination" style={styles.destination}>
          Uploading to {destinationKind} <strong>{destinationLabel}</strong>
        </div>

        {result ? (
          <div style={styles.summary}>
            <strong>{result.importedCount} Command{result.importedCount === 1 ? '' : 's'} imported.</strong>
            {result.skippedCount > 0 && <span>{result.skippedCount} skipped because they were invalid or already existed.</span>}
          </div>
        ) : (
          <div style={styles.list}>
            {preview.items.map(item => (
              <div key={item.index} style={styles.item}>
                <span style={{ ...styles.status, ...(item.status === 'ready' ? styles.ready : styles.skipped) }}>
                  {item.status === 'ready' ? 'Ready' : 'Skipped'}
                </span>
                <div style={styles.itemBody}>
                  <div style={styles.name}>/{item.name}</div>
                  <div style={styles.detail}>
                    {item.status === 'ready'
                      ? (item.command.description || 'Ready to upload')
                      : item.reason}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <div role="alert" style={styles.error}>{error}</div>}
        <div style={styles.actions}>
          {!result && <button type="button" style={styles.cancel} onClick={onCancel} disabled={busy}>Cancel</button>}
          <button
            type="button"
            style={{ ...styles.confirm, ...((!result && (busy || readyCount === 0)) ? styles.disabled : {}) }}
            onClick={result ? onCancel : onConfirm}
            disabled={!result && (busy || readyCount === 0)}
          >
            {result ? 'Close' : busy ? 'Uploading…' : `Upload ${readyCount} Command${readyCount === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}

const styles = {
  backdrop: { position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(15,23,42,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: 'min(580px, 100%)', maxHeight: '85vh', borderRadius: 'var(--border-radius-xl)', border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', boxShadow: 'var(--shadow-float)', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 },
  header: { display: 'flex', justifyContent: 'space-between', gap: 16 },
  title: { fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' },
  subtitle: { marginTop: 3, fontSize: 11, color: 'var(--color-text-tertiary)' },
  destination: { padding: '8px 10px', borderRadius: 'var(--border-radius-md)', border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-secondary)', color: 'var(--color-text-secondary)', fontSize: 12, overflowWrap: 'anywhere' },
  close: { border: 'none', background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 20, cursor: 'pointer' },
  list: { overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7, paddingRight: 2 },
  item: { display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 10px', border: '1px solid var(--color-border-tertiary)', borderRadius: 'var(--border-radius-md)', background: 'var(--color-background-secondary)' },
  status: { flexShrink: 0, borderRadius: 999, padding: '2px 7px', fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' },
  ready: { color: 'var(--color-accent)', background: 'var(--color-accent-light)' },
  skipped: { color: 'var(--color-error-text)', background: 'var(--color-error-bg)' },
  itemBody: { minWidth: 0 },
  name: { color: 'var(--color-text-primary)', fontSize: 12, fontWeight: 650, overflowWrap: 'anywhere' },
  detail: { marginTop: 2, color: 'var(--color-text-tertiary)', fontSize: 11, lineHeight: 1.4, overflowWrap: 'anywhere' },
  summary: { display: 'flex', flexDirection: 'column', gap: 5, padding: 14, borderRadius: 'var(--border-radius-md)', border: '1px solid var(--color-accent-border)', background: 'var(--color-accent-light)', color: 'var(--color-text-primary)', fontSize: 12 },
  error: { color: 'var(--color-error-text)', background: 'var(--color-error-bg)', border: '1px solid var(--color-error-border)', borderRadius: 'var(--border-radius-md)', padding: '8px 10px', fontSize: 11 },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
  cancel: { border: '1px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-md)', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit' },
  confirm: { border: 'none', borderRadius: 'var(--border-radius-md)', background: 'var(--color-accent)', color: 'white', padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 },
  disabled: { opacity: 0.55, cursor: 'default' }
}
