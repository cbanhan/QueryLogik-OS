import { useEffect, useMemo, useRef, useState } from 'react'

const MIN_FRAME_HEIGHT = 72
const MAX_FRAME_HEIGHT = 6000

function buildRichResponseDocument(html, darkMode) {
  const palette = darkMode
    ? {
        background: '#17191d', text: '#f1f5f9', secondary: '#cbd5e1', muted: '#94a3b8',
        border: '#343941', subtle: '#20242a', accent: '#60a5fa', accentSoft: '#1e3a5f',
        success: '#4ade80', successSoft: '#163925', warning: '#fbbf24', warningSoft: '#422f0b',
        danger: '#fb7185', dangerSoft: '#471e27'
      }
    : {
        background: '#ffffff', text: '#0f172a', secondary: '#334155', muted: '#64748b',
        border: '#e2e8f0', subtle: '#f8fafc', accent: '#2563eb', accentSoft: '#eff6ff',
        success: '#15803d', successSoft: '#f0fdf4', warning: '#b45309', warningSoft: '#fffbeb',
        danger: '#be123c', dangerSoft: '#fff1f2'
      }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; media-src 'none'; font-src 'none'; connect-src 'none'">
  <style>
    :root {
      color-scheme: ${darkMode ? 'dark' : 'light'};
      --rr-bg: ${palette.background}; --rr-text: ${palette.text}; --rr-secondary: ${palette.secondary};
      --rr-muted: ${palette.muted}; --rr-border: ${palette.border}; --rr-subtle: ${palette.subtle};
      --rr-accent: ${palette.accent}; --rr-accent-soft: ${palette.accentSoft};
      --rr-success: ${palette.success}; --rr-success-soft: ${palette.successSoft};
      --rr-warning: ${palette.warning}; --rr-warning-soft: ${palette.warningSoft};
      --rr-danger: ${palette.danger}; --rr-danger-soft: ${palette.dangerSoft};
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; overflow-x: hidden; background: var(--rr-bg); color: var(--rr-text); }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; font-size: 14px; line-height: 1.55; }
    body > :first-child { margin-top: 0 !important; }
    body > :last-child { margin-bottom: 0 !important; }
    h1, h2, h3, h4 { color: var(--rr-text); line-height: 1.22; letter-spacing: -0.012em; }
    h1 { margin: 0 0 14px; font-size: 23px; }
    h2 { margin: 22px 0 9px; font-size: 18px; }
    h3 { margin: 17px 0 7px; font-size: 15px; }
    h4 { margin: 14px 0 6px; font-size: 14px; }
    p { margin: 0 0 10px; color: var(--rr-secondary); }
    strong { color: var(--rr-text); font-weight: 650; }
    small, .muted, .caption, .ql-rich-muted { color: var(--rr-muted); font-size: 12px; }
    ul, ol { margin: 8px 0 12px; padding-left: 21px; color: var(--rr-secondary); }
    li { margin: 4px 0; }
    hr { margin: 18px 0; border: 0; border-top: 1px solid var(--rr-border); }
    code { padding: 1px 4px; border-radius: 4px; background: var(--rr-subtle); color: var(--rr-text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .92em; }
    table, .data-table, .ql-rich-table { width: 100%; margin: 10px 0 16px; border-collapse: separate; border-spacing: 0; border: 1px solid var(--rr-border); border-radius: 10px; overflow: hidden; font-size: 13px; }
    th, td { padding: 9px 11px; border-bottom: 1px solid var(--rr-border); text-align: left; vertical-align: top; }
    th { background: var(--rr-subtle); color: var(--rr-muted); font-size: 11px; font-weight: 650; letter-spacing: .035em; text-transform: uppercase; }
    td { color: var(--rr-secondary); }
    tr:last-child td { border-bottom: 0; }
    tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--rr-subtle) 55%, transparent); }
    .ql-rich-root { width: 100%; }
    .ql-rich-section { margin: 17px 0; }
    .ql-rich-header { margin-bottom: 15px; }
    .ql-rich-summary { color: var(--rr-secondary); font-size: 15px; }
    .metric-grid, .card-grid, .comparison-grid, .ql-rich-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; margin: 10px 0 16px; }
    .metric-card, .card, .comparison-card, .ql-rich-card, .ql-rich-metric { min-width: 0; padding: 13px 14px; border: 1px solid var(--rr-border); border-radius: 11px; background: var(--rr-subtle); }
    .metric-label, .eyebrow, .ql-rich-metric-label { color: var(--rr-muted); font-size: 11px; font-weight: 650; letter-spacing: .045em; text-transform: uppercase; }
    .metric-value, .ql-rich-metric-value { margin-top: 4px; color: var(--rr-text); font-size: 24px; font-weight: 720; line-height: 1.2; }
    .metric-detail { margin-top: 3px; color: var(--rr-muted); font-size: 12px; }
    .ql-rich-table-wrap { max-width: 100%; margin: 10px 0 16px; overflow-x: auto; border: 1px solid var(--rr-border); border-radius: 10px; }
    .ql-rich-table-wrap table { margin: 0; border: 0; border-radius: 0; }
    .summary, .callout, .ql-rich-callout { margin: 10px 0 16px; padding: 12px 14px; border-left: 3px solid var(--rr-accent); border-radius: 0 9px 9px 0; background: var(--rr-accent-soft); color: var(--rr-secondary); }
    .callout.success, .ql-rich-callout-success { border-color: var(--rr-success); background: var(--rr-success-soft); }
    .callout.warning, .ql-rich-callout-warning { border-color: var(--rr-warning); background: var(--rr-warning-soft); }
    .callout.danger, .ql-rich-callout-danger { border-color: var(--rr-danger); background: var(--rr-danger-soft); }
    .badge, .status, .ql-rich-badge { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px; background: var(--rr-accent-soft); color: var(--rr-accent); font-size: 11px; font-weight: 650; white-space: nowrap; }
    .badge.success, .status.success, .ql-rich-badge-success { background: var(--rr-success-soft); color: var(--rr-success); }
    .badge.warning, .status.warning, .ql-rich-badge-warning { background: var(--rr-warning-soft); color: var(--rr-warning); }
    .badge.danger, .status.danger, .ql-rich-badge-danger { background: var(--rr-danger-soft); color: var(--rr-danger); }
    .ql-rich-positive { color: var(--rr-success); }
    .ql-rich-negative { color: var(--rr-danger); }
    .ql-rich-number { font-variant-numeric: tabular-nums; text-align: right; }
    .highlight { background: var(--rr-accent-soft); }
    img, table { max-width: 100%; }
    section, article, main, header, div { max-width: 100%; }
    @media (max-width: 520px) {
      .metric-grid, .card-grid, .comparison-grid, .ql-rich-grid { grid-template-columns: 1fr; }
      th, td { padding: 8px; }
    }
  </style>
</head>
<body>${html || ''}</body>
</html>`
}

function DownloadIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M7 1.5v7m0 0 2.5-2.5M7 8.5 4.5 6M2 10.5v2h10v-2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}

export default function RichResponseBlock({ block, sessionId, scopeKey, messageId }) {
  const frameRef = useRef(null)
  const observerRef = useRef(null)
  const measureFrameRef = useRef(null)
  const observedFrameWidthRef = useRef(0)
  const [frameHeight, setFrameHeight] = useState(MIN_FRAME_HEIGHT)
  const [renderError, setRenderError] = useState(false)
  const [exporting, setExporting] = useState(null)
  const [exportError, setExportError] = useState('')
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme === 'dark')
  const canExport = Boolean(sessionId && scopeKey && messageId && block?.id)
  const srcDoc = useMemo(() => buildRichResponseDocument(block?.html, darkMode), [block?.html, darkMode])

  useEffect(() => {
    const themeObserver = new MutationObserver(() => {
      setDarkMode(document.documentElement.dataset.theme === 'dark')
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => themeObserver.disconnect()
  }, [])

  function measureFrame() {
    try {
      const doc = frameRef.current?.contentDocument
      const body = doc?.body
      if (!body) return
      const contentHeight = Math.ceil(Math.max(
        body.scrollHeight || 0,
        body.offsetHeight || 0,
        body.getBoundingClientRect?.().height || 0
      ))
      const nextHeight = Math.max(MIN_FRAME_HEIGHT, Math.min(MAX_FRAME_HEIGHT, contentHeight))
      setFrameHeight(currentHeight => currentHeight === nextHeight ? currentHeight : nextHeight)
      setRenderError(false)
    } catch (error) {
      console.error('Could not measure rich response', error)
      setRenderError(true)
    }
  }

  function scheduleMeasureFrame() {
    if (measureFrameRef.current !== null) return
    measureFrameRef.current = requestAnimationFrame(() => {
      measureFrameRef.current = null
      measureFrame()
    })
  }

  function handleLoad() {
    observerRef.current?.disconnect()
    scheduleMeasureFrame()
    try {
      const frame = frameRef.current
      if (frame && typeof ResizeObserver !== 'undefined') {
        observedFrameWidthRef.current = Math.round(frame.getBoundingClientRect().width)
        observerRef.current = new ResizeObserver(entries => {
          const nextWidth = Math.round(entries[0]?.contentRect?.width || 0)
          if (!nextWidth || nextWidth === observedFrameWidthRef.current) return
          observedFrameWidthRef.current = nextWidth
          scheduleMeasureFrame()
        })
        observerRef.current.observe(frame)
      }
    } catch (error) {
      console.error('Could not observe rich response', error)
      setRenderError(true)
    }
  }

  useEffect(() => {
    setFrameHeight(MIN_FRAME_HEIGHT)
    setRenderError(false)
    const timers = [60, 220, 600].map(delay => setTimeout(scheduleMeasureFrame, delay))
    return () => {
      timers.forEach(timer => clearTimeout(timer))
      observerRef.current?.disconnect()
      observedFrameWidthRef.current = 0
      if (measureFrameRef.current !== null) {
        cancelAnimationFrame(measureFrameRef.current)
        measureFrameRef.current = null
      }
    }
  }, [srcDoc])

  async function exportResponse(format) {
    if (!canExport || exporting) return
    setExportError('')
    setExporting(format)
    try {
      const result = await window.api.richResponseExport({ sessionId, scopeKey, messageId, blockId: block.id, format })
      if (!result?.ok && !result?.canceled) throw new Error(result?.error || `Could not export ${format.toUpperCase()}.`)
    } catch (error) {
      console.error('Failed to export rich response', error)
      setExportError(error.message || `Could not export ${format.toUpperCase()}.`)
    } finally {
      setExporting(null)
    }
  }

  const exportTitle = !canExport
      ? 'Export is available when the response finishes'
      : undefined

  if (!block?.html) {
    return <div className="rich-response-fallback" role="status">This formatted response could not be displayed.</div>
  }

  return (
    <section
      id={block.id ? `rich-response-${block.id}` : undefined}
      className="rich-response-block"
      aria-label={block.title || 'Formatted response'}
    >
      <div className="rich-response-toolbar" aria-label="Formatted response export actions">
        <button
          type="button"
          className="rich-response-export"
          onClick={() => exportResponse('png')}
          disabled={!canExport || Boolean(exporting)}
          title={exportTitle || 'Export as PNG'}
          aria-label="Export formatted response as PNG"
        >
          <DownloadIcon /> {exporting === 'png' ? 'Exporting…' : 'PNG'}
        </button>
        <button
          type="button"
          className="rich-response-export"
          onClick={() => exportResponse('pdf')}
          disabled={!canExport || Boolean(exporting)}
          title={exportTitle || 'Export as PDF'}
          aria-label="Export formatted response as PDF"
        >
          <DownloadIcon /> {exporting === 'pdf' ? 'Exporting…' : 'PDF'}
        </button>
      </div>
      {renderError ? (
        <div className="rich-response-fallback" role="status">This formatted response could not be displayed.</div>
      ) : (
        <iframe
          ref={frameRef}
          className="rich-response-frame"
          title={block.title || 'Formatted response'}
          srcDoc={srcDoc}
          sandbox="allow-same-origin"
          style={{ height: frameHeight }}
          onLoad={handleLoad}
        />
      )}
      {exportError && <div className="rich-response-export-error" role="alert">{exportError}</div>}
    </section>
  )
}
