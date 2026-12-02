import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AdvancedChartCanvas from './AdvancedChartCanvas'
import { ChartRenderBoundary } from './AdvancedChartBlock'

const fixtures = [
  { label: 'Bars + trend', config: { kind: 'advanced', version: 1, type: 'combo', title: 'Revenue is growing steadily', subtitle: 'Monthly revenue with a three-month moving average', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'], yLabel: 'Revenue', format: 'currency', currency: 'USD', series: [{ id: 'revenue', name: 'Revenue', type: 'bar', color: '#4f83e3', data: [18000, 22500, 20500, 28000, 31000, 29500, 35000, 42000] }], trend: { seriesId: 'revenue', method: 'movingAverage', window: 3, color: '#168568' } } },
  { label: 'All green', config: { kind: 'advanced', version: 1, type: 'combo', title: 'A quieter, all-green palette', subtitle: 'User styling overrides the default palette', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], palette: ['#168568', '#70b99a'], series: [{ id: 'orders', name: 'Orders', type: 'bar', data: [90, 110, 105, 130, 144, 125, 160] }, { id: 'target', name: 'Target', type: 'line', lineStyle: 'dashed', data: [100, 100, 110, 120, 130, 140, 150] }] } },
  { label: 'Purchase timing', config: { kind: 'advanced', version: 1, type: 'histogram', title: 'When customers purchase again', subtitle: 'Illustrative repeat purchasers only; non-returners are excluded', xLabel: 'Days after first purchase', yLabel: 'Customers', histogram: { bins: 12 }, series: [{ id: 'days', name: 'Days to second purchase', type: 'bar', data: [1, 2, 3, 4, 5, 6, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 12, 12, 12, 13, 14, 14, 15, 17, 20, 22, 27, 30, 34, 40] }], annotations: [{ type: 'range', axis: 'x', from: 7, to: 14, label: '7–14 days', color: '#168568' }] } },
  { label: 'Scatter highlight', config: { kind: 'advanced', version: 1, type: 'scatter', title: 'A concentration of repeat customers', subtitle: 'An illustrative highlighted region, not an inferred statistical cluster', xLabel: 'Days to second purchase', yLabel: 'Second purchase value ($)', series: [{ id: 'customers', name: 'Customers', type: 'scatter', markerSize: 8, data: [[2, 20], [5, 35], [8, 50], [9, 55], [10, 40], [11, 65], [12, 50], [13, 70], [14, 55], [18, 120], [25, 90], [30, 40]] }], annotations: [{ type: 'ellipse', x: 11, y: 55, radiusX: 5, radiusY: 22, label: 'Highlighted customers', color: '#d79736' }] } },
  { label: 'Long labels', config: { kind: 'advanced', version: 1, type: 'bar', title: 'Performance by customer segment', orientation: 'horizontal', labels: ['Enterprise · North America', 'Small business · Europe', 'Independent creators · Asia Pacific', 'Education & nonprofit'], series: [{ id: 'sales', name: 'Sales', type: 'bar', data: [230, 180, 145, 90] }] } },
  { label: 'Negative + missing', config: { kind: 'advanced', version: 1, type: 'line', title: 'Net change over time', subtitle: 'Missing observations remain gaps', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], yLabel: 'Change', series: [{ id: 'change', name: 'Net change', type: 'line', data: [-20, 14, null, -8, 25, 40] }], annotations: [{ type: 'line', axis: 'y', value: 0, label: 'Baseline' }] } },
  { label: 'Composition', config: { kind: 'advanced', version: 1, type: 'doughnut', title: 'Where orders come from', labels: ['Direct', 'Search', 'Referral', 'Other'], series: [{ id: 'orders', name: 'Orders', type: 'bar', data: [48, 28, 16, 8] }] } },
  { label: 'Empty result', config: { kind: 'advanced', version: 1, type: 'bar', title: 'No matching purchases', labels: [], series: [{ id: 'orders', name: 'Orders', type: 'bar', data: [] }] } }
]

export default function ChartGallery({ onClose }) {
  const [selected, setSelected] = useState(0)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light')
  const [narrow, setNarrow] = useState(false)
  const dialogRef = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus()
    const key = event => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current() }
      if (event.key !== 'Tab') return
      const buttons = [...dialogRef.current.querySelectorAll('button')].filter(button => !button.disabled)
      const first = buttons[0], last = buttons.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); previous?.focus?.() }
  }, [])
  return createPortal(
    <div style={styles.backdrop} className="titlebar-no-drag" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="chart-gallery-title" data-theme={theme} style={{ ...styles.dialog, ...(theme === 'light' ? lightVariables : {}) }}>
        <header style={styles.header}>
          <div><h2 id="chart-gallery-title" style={styles.title}>Chart gallery</h2><p style={styles.subtitle}>Preview charts with sample data. No database connection needed.</p></div>
          <button style={styles.button} onClick={onClose} aria-label="Close chart gallery">×</button>
        </header>
        <nav aria-label="Chart examples" style={styles.tabs}>{fixtures.map((fixture, index) => <button key={fixture.label} style={{ ...styles.button, ...(selected === index ? styles.active : {}) }} aria-pressed={selected === index} onClick={() => setSelected(index)}>{fixture.label}</button>)}</nav>
        <div style={styles.controls}>
          <button style={styles.button} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light preview' : 'Dark preview'}</button>
          <button style={styles.button} aria-pressed={narrow} onClick={() => setNarrow(!narrow)}>{narrow ? 'Full width' : 'Narrow width'}</button>
        </div>
        <div style={{ ...styles.preview, maxWidth: narrow ? 380 : '100%' }}>
          <ChartRenderBoundary resetKey={selected}><AdvancedChartCanvas config={fixtures[selected].config} theme={theme} height={400} /></ChartRenderBoundary>
        </div>
      </section>
    </div>, document.body
  )
}

const styles = {
  backdrop: { position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(15,23,42,.38)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: 960, maxWidth: '100%', maxHeight: 'calc(100vh - 48px)', overflow: 'auto', outline: 'none', padding: 22, borderRadius: 16, background: 'var(--color-background-primary)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-secondary)', boxShadow: 'var(--shadow-float)' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 20 },
  title: { fontSize: 17, margin: 0 },
  subtitle: { fontSize: 12, color: 'var(--color-text-secondary)', margin: '6px 0 16px' },
  tabs: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  button: { border: '1px solid var(--color-border-secondary)', borderRadius: 7, padding: '7px 10px', fontSize: 11, background: 'var(--color-background-secondary)', color: 'var(--color-text-secondary)', cursor: 'pointer' },
  active: { color: 'var(--color-accent)', borderColor: 'var(--color-accent)', background: 'var(--color-accent-light)' },
  controls: { display: 'flex', gap: 6, justifyContent: 'flex-end', margin: '16px 0' },
  preview: { margin: '0 auto', border: '1px solid var(--color-border-tertiary)', borderRadius: 12, overflow: 'hidden', width: '100%' }
}

const lightVariables = {
  '--color-background-primary': '#ffffff', '--color-background-secondary': '#f0f3f8',
  '--color-border-tertiary': '#e2e8f0', '--color-border-secondary': '#cbd5e1',
  '--color-text-primary': '#0f172a', '--color-text-secondary': '#64748b',
  '--color-accent': '#2563eb', '--color-accent-light': '#eff6ff'
}
