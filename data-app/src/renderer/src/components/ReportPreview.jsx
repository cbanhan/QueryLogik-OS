import { useEffect, useRef, useState } from 'react'

export default function ReportPreview({ report }) {
  const frameRef = useRef(null)
  const [document, setDocument] = useState('')
  const [error, setError] = useState('')
  const [height, setHeight] = useState(180)

  useEffect(() => {
    let cancelled = false
    setDocument('')
    setError('')
    import('../../../shared/reports/document.mjs').then(({ buildReportExportHtml }) => {
      const html = buildReportExportHtml(report)
      if (!cancelled) { setHeight(180); setDocument(html) }
    }).catch(err => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [report])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !document) return
    let observer
    const observe = () => {
      observer?.disconnect()
      const page = frame.contentDocument?.querySelector('.ql-report-page')
      if (!page) return
      const measure = () => setHeight(Math.ceil(page.getBoundingClientRect().height))
      observer = new ResizeObserver(measure)
      observer.observe(page)
      frame.contentDocument.fonts.ready.then(measure)
      measure()
    }
    frame.addEventListener('load', observe)
    observe()
    return () => { observer?.disconnect(); frame.removeEventListener('load', observe) }
  }, [document])

  if (error) return <p role="alert">Could not render report: {error}</p>
  if (!document) return <p>Preparing report preview…</p>
  return <iframe ref={frameRef} title={report?.title || 'Report preview'} srcDoc={document}
    sandbox="allow-same-origin" style={{ width: '100%', height, border: 0, display: 'block', background: '#fff' }} />
}
