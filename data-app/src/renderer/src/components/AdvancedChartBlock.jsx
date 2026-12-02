import { Component, useState } from 'react'
import AdvancedChartCanvas from './AdvancedChartCanvas'

export class ChartRenderBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidUpdate(previous) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }
  render() {
    if (this.state.failed) return <p role="status" style={{ padding: 20, color: 'var(--color-text-secondary)', fontSize: 12 }}>This chart could not be displayed.</p>
    return this.props.children
  }
}

export default function AdvancedChartBlock({ config, blockId, displayId = blockId, messageId, sessionId, scopeKey, isPinned, onTogglePin, showPin = Boolean(onTogglePin), highlighted }) {
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const canExport = Boolean(blockId && messageId && sessionId && scopeKey)
  async function download(format) {
    if (!canExport || exporting) return
    setExporting(true)
    setExportError('')
    try {
      const result = await window.api.advancedChartExport({ sessionId, scopeKey, messageId, blockId, format })
      if (!result?.ok && !result?.canceled) throw new Error('Export failed')
    } catch {
      setExportError('Could not export this chart. Please try again.')
    } finally {
      setExporting(false)
    }
  }
  return (
    <section id={displayId ? `result-${displayId}` : undefined} data-result-block-id={displayId} style={{ ...styles.card, ...(highlighted ? { outline: '2px solid var(--color-accent)', outlineOffset: 3 } : {}) }}>
      <div style={styles.header}>
        <span style={styles.label}>Chart</span>
        <div style={styles.actions}>
          {['png', 'svg'].map(format => <button key={format} type="button" aria-label={`Download chart as ${format.toUpperCase()}`} style={styles.button} disabled={!canExport || exporting} onClick={() => download(format)} title={canExport ? `Download chart as ${format.toUpperCase()}` : 'Export available when the response finishes'}>{format.toUpperCase()}</button>)}
          {showPin && <button type="button" style={{ ...styles.button, ...(isPinned ? { color: 'var(--color-accent)' } : {}) }} disabled={!onTogglePin} onClick={onTogglePin} aria-pressed={Boolean(isPinned)} aria-label={isPinned ? 'Unpin chart' : 'Pin chart'} title={isPinned ? 'Unpin chart' : 'Pin chart'}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.35" aria-hidden="true"><path d="M5.4 2.2h5.2l-.8 3.4 2 2v1H8.7v4.9L8 14.3l-.7-.8V8.6H4.2v-1l2-2-.8-3.4Z" strokeLinejoin="round" /></svg>
          </button>}
        </div>
      </div>
      <ChartRenderBoundary resetKey={config}>
        <AdvancedChartCanvas config={config} />
      </ChartRenderBoundary>
      {exportError && <p role="status" style={styles.error}>{exportError}</p>}
    </section>
  )
}

const styles = {
  card: { background: 'var(--color-background-primary)', border: '1px solid var(--color-border-tertiary)', borderRadius: 'var(--border-radius-lg)', overflow: 'hidden', marginBottom: 8 },
  header: { padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--color-border-tertiary)' },
  label: { fontSize: 'var(--chat-fs-meta, 11px)', color: 'var(--color-text-tertiary)', flex: 1 },
  actions: { display: 'flex', gap: 6 },
  button: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 24, padding: '3px 8px', border: '1px solid var(--color-border-secondary)', borderRadius: 6, background: 'var(--color-background-primary)', color: 'var(--color-text-secondary)', font: 'inherit', fontSize: 10, cursor: 'pointer' },
  error: { padding: '0 14px 12px', margin: 0, fontSize: 12, color: 'var(--color-text-secondary)' }
}
