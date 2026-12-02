import sanitizeHtml from 'sanitize-html'

export const RICH_RESPONSE_LIMITS = Object.freeze({
  titleChars: 120,
  contextTextChars: 12000,
  sourceHtmlChars: 120000,
  sanitizedHtmlChars: 100000
})

export const RICH_RESPONSE_CLASSES = Object.freeze([
  'ql-rich-root',
  'ql-rich-section',
  'ql-rich-header',
  'ql-rich-summary',
  'ql-rich-grid',
  'ql-rich-card',
  'ql-rich-metric',
  'ql-rich-metric-label',
  'ql-rich-metric-value',
  'ql-rich-table-wrap',
  'ql-rich-table',
  'ql-rich-callout',
  'ql-rich-callout-info',
  'ql-rich-callout-success',
  'ql-rich-callout-warning',
  'ql-rich-callout-danger',
  'ql-rich-badge',
  'ql-rich-badge-neutral',
  'ql-rich-badge-success',
  'ql-rich-badge-warning',
  'ql-rich-badge-danger',
  'ql-rich-muted',
  'ql-rich-positive',
  'ql-rich-negative',
  'ql-rich-number'
])

const ALLOWED_TAGS = [
  'article', 'section', 'header', 'footer', 'div',
  'h1', 'h2', 'h3', 'h4', 'p', 'span', 'strong', 'em', 'small', 'mark',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'code', 'pre', 'hr', 'br',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'figure', 'figcaption'
]

const ALLOWED_ATTRIBUTES = {
  '*': ['class', 'role', 'aria-label'],
  ol: ['start', 'reversed'],
  li: ['value'],
  col: ['span'],
  th: ['scope', 'colspan', 'rowspan', 'abbr'],
  td: ['colspan', 'rowspan']
}

function normalizedText(value, maxChars) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, maxChars)
}

export function sanitizeRichResponse(input = {}) {
  const rawTitle = String(input.title ?? '').trim()
  const rawContextText = String(input.contextText ?? '').trim()
  const rawHtml = String(input.html ?? '').trim()

  if (!rawTitle) return { ok: false, error: 'Rich response title is required.' }
  if (rawTitle.length > RICH_RESPONSE_LIMITS.titleChars) {
    return { ok: false, error: `Rich response title must be ${RICH_RESPONSE_LIMITS.titleChars} characters or fewer.` }
  }
  if (!rawContextText) return { ok: false, error: 'Rich response contextText is required.' }
  if (rawContextText.length > RICH_RESPONSE_LIMITS.contextTextChars) {
    return { ok: false, error: `Rich response contextText must be ${RICH_RESPONSE_LIMITS.contextTextChars} characters or fewer.` }
  }
  if (!rawHtml) return { ok: false, error: 'Rich response HTML is empty.' }
  if (rawHtml.length > RICH_RESPONSE_LIMITS.sourceHtmlChars) {
    return { ok: false, error: `Rich response HTML must be ${RICH_RESPONSE_LIMITS.sourceHtmlChars} characters or fewer.` }
  }

  const html = sanitizeHtml(rawHtml, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedClasses: { '*': RICH_RESPONSE_CLASSES },
    allowedSchemes: [],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    enforceHtmlBoundary: true,
    parseStyleAttributes: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript']
  }).trim()

  if (!html) return { ok: false, error: 'Rich response HTML had no supported content after sanitization.' }
  if (html.length > RICH_RESPONSE_LIMITS.sanitizedHtmlChars) {
    return { ok: false, error: `Sanitized rich response HTML must be ${RICH_RESPONSE_LIMITS.sanitizedHtmlChars} characters or fewer.` }
  }

  return {
    ok: true,
    value: {
      title: normalizedText(rawTitle, RICH_RESPONSE_LIMITS.titleChars),
      contextText: normalizedText(rawContextText, RICH_RESPONSE_LIMITS.contextTextChars),
      html
    }
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function buildRichResponseExportHtml(block = {}) {
  const validation = sanitizeRichResponse(block)
  if (!validation.ok) throw new Error(validation.error)
  const { title, html } = validation.value
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; media-src 'none'; font-src 'none'; connect-src 'none'" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color: #172033; background: #f6f8fb; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px; background: #f6f8fb; }
    .ql-rich-export { width: min(960px, 100%); margin: 0 auto; background: #fff; border: 1px solid #e3e8f0; border-radius: 18px; padding: 32px; }
    h1, h2, h3, h4 { color: #172033; line-height: 1.2; margin: 0 0 12px; }
    h1 { font-size: 26px; } h2 { font-size: 20px; margin-top: 22px; } h3 { font-size: 16px; margin-top: 18px; }
    p, li, dd { color: #3d4960; line-height: 1.55; }
    p { margin: 8px 0; } ul, ol { margin: 10px 0; padding-left: 24px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    caption { text-align: left; font-weight: 650; margin-bottom: 10px; }
    th, td { border-bottom: 1px solid #e3e8f0; padding: 10px 12px; text-align: left; vertical-align: top; }
    th { color: #536078; background: #f7f9fc; font-weight: 650; }
    .ql-rich-section { margin: 20px 0; }
    .ql-rich-header { margin-bottom: 20px; }
    .ql-rich-summary { color: #536078; font-size: 15px; }
    .ql-rich-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 16px 0; }
    .ql-rich-card, .ql-rich-metric { border: 1px solid #e3e8f0; border-radius: 12px; padding: 16px; background: #fff; }
    .ql-rich-metric-label { color: #667085; font-size: 12px; font-weight: 650; text-transform: uppercase; letter-spacing: .04em; }
    .ql-rich-metric-value { color: #172033; font-size: 24px; font-weight: 720; margin-top: 5px; }
    .ql-rich-table-wrap { overflow-x: auto; margin: 16px 0; border: 1px solid #e3e8f0; border-radius: 12px; }
    .ql-rich-table-wrap table { margin: 0; }
    .ql-rich-callout { border-left: 4px solid #7192c7; background: #f3f6fb; border-radius: 8px; padding: 12px 14px; margin: 14px 0; }
    .ql-rich-callout-success { border-color: #2f9e67; background: #effaf4; }
    .ql-rich-callout-warning { border-color: #d99a20; background: #fff8e8; }
    .ql-rich-callout-danger { border-color: #d65353; background: #fff2f2; }
    .ql-rich-badge { display: inline-block; border-radius: 999px; padding: 3px 8px; background: #edf1f7; color: #536078; font-size: 12px; font-weight: 650; }
    .ql-rich-badge-success, .ql-rich-positive { color: #237a50; } .ql-rich-badge-success { background: #e7f7ef; }
    .ql-rich-badge-warning { color: #966510; background: #fff2ce; }
    .ql-rich-badge-danger, .ql-rich-negative { color: #b33c3c; } .ql-rich-badge-danger { background: #fdeaea; }
    .ql-rich-muted { color: #758096; } .ql-rich-number { font-variant-numeric: tabular-nums; text-align: right; }
    blockquote { margin: 14px 0; padding: 4px 0 4px 16px; border-left: 3px solid #ccd5e3; color: #536078; }
    pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #f4f6f9; border-radius: 5px; }
    code { padding: 2px 5px; } pre { padding: 12px; overflow-wrap: anywhere; white-space: pre-wrap; }
    @media print { body { padding: 0; background: #fff; } .ql-rich-export { border: 0; border-radius: 0; } }
  </style>
</head>
<body><main class="ql-rich-export" aria-label="${escapeHtml(title)}">${html}</main></body>
</html>`
}

export function findTrustedRichResponse(messages, messageId, blockId) {
  if (!Array.isArray(messages) || !messageId || !blockId) return null
  const message = messages.find(item => item?.id === messageId && item?.role === 'assistant')
  if (!Array.isArray(message?.content)) return null
  const block = message.content.find(item => item?.id === blockId && item?.type === 'rich_response')
  if (!block) return null
  const validation = sanitizeRichResponse(block)
  return validation.ok ? { ...block, ...validation.value } : null
}

export function richResponseModelContext(block = {}, maxChars = RICH_RESPONSE_LIMITS.contextTextChars) {
  const title = normalizedText(block.title || 'Untitled', RICH_RESPONSE_LIMITS.titleChars)
  const contextText = normalizedText(block.contextText, Math.max(0, maxChars))
  return contextText ? `Inline rich response: ${title}\n${contextText}` : `Inline rich response: ${title}`
}
