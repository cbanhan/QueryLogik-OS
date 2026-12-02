import { useEffect, useRef } from 'react'
import { Bar, Line, Pie, Doughnut } from 'react-chartjs-2'
import {
  Chart as ChartJS,
  CategoryScale, LinearScale,
  BarElement, LineElement, PointElement,
  ArcElement, Title, Tooltip, Legend
} from 'chart.js'

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, ArcElement, Title, Tooltip, Legend)

const PALETTE = ['#2563eb', '#7c3aed', '#059669', '#d97706', '#dc2626', '#0891b2', '#9333ea', '#65a30d']

const COMPONENTS = { bar: Bar, line: Line, pie: Pie, doughnut: Doughnut }

export default function ChartBlock({ config, blockId, isPinned, onTogglePin, showPin = Boolean(onTogglePin), highlighted }) {
  const chartRef = useRef(null)
  const chartWrapRef = useRef(null)
  const { type = 'bar', title, labels = [], datasets = [] } = config
  const ChartComponent = COMPONENTS[type] || Bar
  const isRadial = type === 'pie' || type === 'doughnut'

  const data = {
    labels,
    datasets: datasets.map((ds, i) => ({
      ...ds,
      backgroundColor: ds.backgroundColor || (
        isRadial
          ? labels.map((_, j) => PALETTE[j % PALETTE.length] + 'cc')
          : PALETTE[i % PALETTE.length] + '99'
      ),
      borderColor: ds.borderColor || PALETTE[i % PALETTE.length],
      borderWidth: 1.5,
      borderRadius: type === 'bar' ? 4 : undefined,
      tension: type === 'line' ? 0.3 : undefined,
      pointRadius: type === 'line' ? 3 : undefined,
    }))
  }

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: datasets.length > 1 || isRadial,
        labels: { font: { size: 11 }, boxWidth: 12, padding: 12 }
      },
      title: { display: !!title, text: title, font: { size: 12, weight: '500' }, padding: { bottom: 12 } },
      tooltip: { titleFont: { size: 11 }, bodyFont: { size: 11 } }
    },
    ...(isRadial ? {} : {
      scales: {
        x: { ticks: { font: { size: 11 } }, grid: { display: false } },
        y: { ticks: { font: { size: 11 } }, grid: { color: '#f1f5f9' } }
      }
    })
  }

  useEffect(() => {
    const wrapper = chartWrapRef.current
    if (!wrapper || typeof ResizeObserver === 'undefined') return undefined

    const observer = new ResizeObserver(() => {
      window.requestAnimationFrame(() => {
        chartRef.current?.resize()
      })
    })
    observer.observe(wrapper)
    return () => observer.disconnect()
  }, [])

  function downloadPng() {
    if (!chartRef.current) return

    const original = chartRef.current.canvas
    const temp = document.createElement('canvas')
    temp.width = original.width
    temp.height = original.height

    const ctx = temp.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, temp.width, temp.height)
    ctx.drawImage(original, 0, 0)

    const filenameBase = title
      ? title.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
      : 'chart'
    const link = document.createElement('a')
    link.href = temp.toDataURL('image/png')
    link.download = `${filenameBase || 'chart'}.png`
    link.click()
  }

  return (
    <div id={blockId ? `result-${blockId}` : undefined} data-result-block-id={blockId} style={{ ...styles.card, ...(highlighted ? styles.highlightedResult : {}) }}>
      <div style={styles.header}>
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#2563eb" strokeWidth="1.5">
          <rect x="1" y="6" width="3" height="7" rx="0.5"/>
          <rect x="5.5" y="3" width="3" height="10" rx="0.5"/>
          <rect x="10" y="1" width="3" height="12" rx="0.5"/>
        </svg>
        <span style={styles.headerLabel}>
          {title || (type.charAt(0).toUpperCase() + type.slice(1) + ' chart')}
        </span>
        <div style={styles.exportBtns}>
          <button
            style={styles.exportBtn}
            onClick={downloadPng}
            title="Download chart as PNG"
            aria-label="Download chart as PNG"
          >
            Export as PNG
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
              title={!onTogglePin ? 'Pin available when the response finishes' : isPinned ? 'Unpin chart' : 'Pin chart'}
              aria-label={!onTogglePin ? 'Pin available when the response finishes' : isPinned ? 'Unpin chart' : 'Pin chart'}
              aria-pressed={isPinned}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
                <path d="M5.4 2.2h5.2l-.8 3.4 2 2v1H8.7v4.9L8 14.3l-.7-.8V8.6H4.2v-1l2-2-.8-3.4Z" strokeLinejoin="round"/>
              </svg>
            </button>
          )}
        </div>
      </div>
      <div ref={chartWrapRef} style={isRadial ? styles.radialChartWrap : styles.chartWrap}>
        <ChartComponent ref={chartRef} data={data} options={options} />
      </div>
    </div>
  )
}

const styles = {
  card: {
    background: 'var(--color-background-primary)',
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-lg)',
    overflow: 'hidden',
    marginBottom: 6
  },
  header: {
    padding: '8px 12px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    display: 'flex', alignItems: 'center', gap: 7
  },
  headerLabel: {
    fontSize: 'var(--chat-fs-meta)',
    fontWeight: 500,
    color: 'var(--color-text-secondary)',
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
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
    outlineOffset: 3
  },
  chartWrap: {
    padding: '14px 16px',
    height: 'var(--chat-chart-height)',
    minHeight: 180,
    position: 'relative'
  },
  radialChartWrap: {
    padding: '14px 16px',
    width: 'min(100%, var(--chat-chart-radial-size))',
    height: 'var(--chat-chart-radial-size)',
    minHeight: 220,
    maxHeight: 'var(--chat-chart-radial-size)',
    margin: '0 auto',
    position: 'relative'
  }
}
