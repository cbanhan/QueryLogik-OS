import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeRichResponse, buildRichResponseExportHtml } from '../src/main/richResponses/index.mjs'

const block = {
  title: 'Revenue <overview>',
  contextText: 'Net revenue',
  html: `<base href="https://example.invalid/"><meta http-equiv="refresh" content="5">
    <svg><animate attributeName="fill" values="blue;red"></animate></svg>
    <noscript><p>Fallback text</p></noscript>
    <p class="ql-rich-summary" style="color: blue">Net revenue</p>`
}

test('rich responses preserve semantic content without navigation, embedded graphics or inline styles', () => {
  const result = sanitizeRichResponse(block)
  assert.equal(result.ok, true)
  assert.equal(result.value.html, '<p class="ql-rich-summary">Net revenue</p>')
  assert.deepEqual(sanitizeRichResponse(result.value), result)
})

test('rich export applies the same restrictions when loading a previously stored fragment', () => {
  const html = buildRichResponseExportHtml(block)
  assert.match(html, /<title>Revenue &lt;overview&gt;<\/title>/)
  assert.match(html, /default-src 'none'/)
  assert.match(html, /<p class="ql-rich-summary">Net revenue<\/p>/)
  assert.doesNotMatch(html, /example\.invalid|http-equiv="refresh"|<svg|<animate|Fallback text|style="color:/i)
})
