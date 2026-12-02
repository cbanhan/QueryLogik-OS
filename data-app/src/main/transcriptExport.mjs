import { renderAdvancedChartSvg } from './charts/export.mjs'

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
// Keep scalar arrays (especially SQL rows) on one line without dropping values.
function debugJson(value, depth = 0) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object')) return JSON.stringify(value)
  const entries = Array.isArray(value) ? value.map(item => debugJson(item, depth + 1))
    : Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => `${JSON.stringify(key)}: ${debugJson(item, depth + 1)}`)
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  if (!entries.length) return open + close
  return `${open}\n${entries.map(entry => '  '.repeat(depth + 1) + entry).join(',\n')}\n${'  '.repeat(depth)}${close}`
}
const json = value => escapeHtml(debugJson(value))

export function buildTranscriptExportHtml({ session, messages, reports = [], appVersion, exportedAt = new Date().toISOString() }) {
  const charts = new Map(messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
    .filter(block => block.type === 'advanced_chart').map(block => [block.id, block]))
  function renderBlock(block, index) {
    if (block.type === 'text' && typeof block.content === 'string') {
      const { content, ...metadata } = block
      return `<section class="block"><h3>Block ${index + 1}: text</h3><pre class="metadata">${json(metadata)}</pre><pre class="message-text">${escapeHtml(content)}</pre></section>`
    }
    let preview = ''
    const chart = block.type === 'advanced_chart' ? block : block.type === 'chart_reference' ? charts.get(block.chartId) : null
    if (chart) {
      try {
        // Only app-rendered SVG is embedded. Stored HTML and all other data are escaped.
        const svg = renderAdvancedChartSvg(chart.config, { width: 1000, height: 520 })
        preview = `<figure><img alt="Chart preview" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></figure>`
      } catch {
        preview = '<p class="note">Chart preview unavailable; the complete saved configuration follows.</p>'
      }
    }
    return `<section class="block"><h3>Block ${index + 1}: ${escapeHtml(block.type || 'unknown')}</h3>${preview}<pre>${json(block)}</pre></section>`
  }
  const conversation = messages.map((message, index) => {
    const { content, ...metadata } = message
    const body = Array.isArray(content) ? content.map(renderBlock).join('')
      : `<pre class="message-text">${typeof content === 'string' ? escapeHtml(content) : json(content)}</pre>`
    return `<article><h2>${index + 1}. ${escapeHtml(message.role || 'Unknown')}</h2><pre class="metadata">${json(metadata)}</pre>${body}</article>`
  }).join('')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Chat transcript</title><style>
@page { size: A4; margin: 16mm 14mm 19mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #172033; background: white; font: 11px/1.5 -apple-system, BlinkMacSystemFont, sans-serif; }
h1 { font-size: 24px; margin: 0 0 8px; overflow-wrap: anywhere; }
h2 { font-size: 16px; border-bottom: 2px solid #dbe4ef; padding-bottom: 5px; margin: 24px 0 8px; }
h3 { font-size: 12px; color: #2456a6; margin: 14px 0 5px; }
h1,h2,h3 { break-after: avoid; }
pre { font: 9px/1.5 Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; margin: 6px 0 12px; tab-size: 2; }
.message-text { font: inherit; }
.metadata,.note { color: #526174; }
figure { margin: 8px 0; break-inside: avoid; }
img { display: block; width: 100%; height: auto; }
.reports { break-before: page; }
</style></head><body><h1>${escapeHtml(session.title || 'Untitled chat')}</h1>
<p class="note">QueryLogik development transcript | Version ${escapeHtml(appVersion)} | Exported ${escapeHtml(exportedAt)}</p>
<pre class="metadata">${json({ sessionId: session.id, scopeKey: session.scopeKey, createdAt: session.createdAt, messageCount: messages.length })}</pre>
<p>Complete saved conversation, in order. All stored blocks and result rows are included without truncation. Chart previews show the current saved version. Raw provider requests, system prompts, and intermediate tool events are not retained in the saved transcript.</p>
${conversation || '<p>No messages saved.</p>'}
${reports.length ? `<section class="reports"><h2>Saved report artifacts (${reports.length})</h2><p>Complete stored report content, including HTML source and chart specifications.</p>${reports.map((report, index) => `<h3>Report ${index + 1}: ${escapeHtml(report.title)}</h3><pre>${json(report)}</pre>`).join('')}</section>` : ''}
</body></html>`
}
