import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTranscriptExportHtml } from '../src/main/transcriptExport.mjs'

const session = { id: 's1', scopeKey: 'connection:one', title: 'Debug <chat>' }

test('exports every stored message, block, result row and report without truncation', () => {
  const rows = Array.from({ length: 1100 }, (_, i) => [`ROW_${i}`, i])
  const html = buildTranscriptExportHtml({ session, appVersion: 'test', messages: [
    { role: 'user', content: 'Show all orders' },
    { id: 'm1', role: 'assistant', content: [
      { type: 'tool_call', id: 'sql-1', sql: 'SELECT * FROM orders', status: 'done', result: { columns: ['id', 'value'], rows } },
      { type: 'text', content: 'All orders.' },
      { type: 'tool_call', status: 'error', error: 'Query failed' },
      { type: 'future_block', debug: 'Preserve unknown blocks' }
    ] }
  ], reports: [{ id: 'r1', title: 'Report', html: '<p>Full report content</p>', chartSpecs: [] }] })
  for (const text of ['Show all orders', 'SELECT * FROM orders', 'ROW_1099', 'All orders.', 'Query failed', 'Preserve unknown blocks', 'Full report content']) assert.ok(html.includes(text))
  assert.match(html, /Debug &lt;chat&gt;/)
  assert.match(html, /&lt;p&gt;Full report content&lt;\/p&gt;/)
})

test('stored text and HTML cannot execute or load external resources', () => {
  const payload = '</pre><script>alert(1)</script><img src="https://example.com">'
  const html = buildTranscriptExportHtml({ session, messages: [{ role: 'user', content: payload },
    { role: 'assistant', content: [{ type: 'rich_response', html: payload }] }] })
  assert.ok(!html.includes('<script>'))
  assert.ok(!html.includes('<img src="https://'))
  assert.match(html, /default-src 'none'/)
})

test('chart references render canonical previews and invalid charts retain full debug data', () => {
  const config = { kind: 'advanced', version: 1, type: 'bar', title: 'Sales', labels: ['A', 'B'], series: [{ id: 'sales', name: 'Sales', type: 'bar', data: [4, 8] }] }
  const html = buildTranscriptExportHtml({ session, messages: [{ role: 'assistant', content: [
    { id: 'c1', type: 'advanced_chart', revision: 2, config },
    { id: 'ref1', type: 'chart_reference', chartId: 'c1' },
    { id: 'bad', type: 'advanced_chart', config: { type: 'invalid', retained: 'debug-value' } }
  ] }] })
  assert.equal((html.match(/data:image\/svg\+xml;base64,/g) || []).length, 2)
  assert.match(html, /Chart preview unavailable/)
  assert.match(html, /debug-value/)
  assert.match(html, /ref1/)
})
