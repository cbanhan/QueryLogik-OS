import { useEffect, useRef, useState } from 'react'

export default function ConnectionProfileDownloadDialog({ connectionName, supportsCommands, onDownload, onClose }) {
  const [includeCommands, setIncludeCommands] = useState(false)
  const [includeRules, setIncludeRules] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef(null)
  const downloading = useRef(false)
  useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus()
    return () => previous?.focus?.()
  }, [])
  async function download() {
    if (downloading.current) return
    downloading.current = true
    setBusy(true); setError('')
    try {
      const result = await onDownload({ includeCommands: supportsCommands && includeCommands, includeRules })
      if (result?.ok) onClose()
      else if (!result?.canceled) setError(result?.error || 'Could not download the connection profile.')
    } catch { setError('Could not download the connection profile.') }
    finally { downloading.current = false; setBusy(false) }
  }
  function keydown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onClose() }
    if (event.key !== 'Tab') return
    const nodes = [...dialogRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
    const first = nodes[0], last = nodes.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  return <div style={styles.backdrop} className="titlebar-no-drag" onKeyDown={keydown}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="profile-download-title" style={styles.dialog}>
      <div style={styles.header}><h2 id="profile-download-title" style={{ fontSize: 18 }}>Download connection profile</h2><button style={styles.button} onClick={onClose} disabled={busy} aria-label="Close download options">×</button></div>
      <p style={styles.description}>Choose what to include with the connection details for <strong>{connectionName || 'this connection'}</strong>.</p>
      {supportsCommands && <label style={styles.option}><input type="checkbox" checked={includeCommands} disabled={busy} onChange={e => setIncludeCommands(e.target.checked)} /> Include commands</label>}
      <label style={styles.option}><input type="checkbox" checked={includeRules} disabled={busy} onChange={e => setIncludeRules(e.target.checked)} /> Include data rules</label>
      <p style={styles.description}>Includes your password as plain text. Store and transfer securely.</p>
      {error && <p role="alert" style={{ color: 'var(--color-error-text)' }}>{error}</p>}
      <div style={styles.actions}><button style={styles.button} disabled={busy} onClick={onClose}>Cancel</button><button style={{ ...styles.button, background: 'var(--color-accent)', color: 'white' }} disabled={busy} onClick={download}>{busy ? 'Downloading…' : 'Download'}</button></div>
    </div>
  </div>
}
const styles = {
  backdrop: { position: 'fixed', inset: 0, zIndex: 1400, background: 'rgba(15,23,42,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: 'min(480px, 100%)', maxHeight: '85vh', overflow: 'auto', padding: 24, borderRadius: 14, border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', color: 'var(--color-text-primary)', boxShadow: 'var(--shadow-float)', display: 'flex', flexDirection: 'column', gap: 16, outline: 'none' },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  description: { fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' },
  option: { display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, cursor: 'pointer' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  button: { padding: '8px 14px', border: '1px solid var(--color-border-secondary)', borderRadius: 7, background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', font: 'inherit', cursor: 'pointer' }
}
