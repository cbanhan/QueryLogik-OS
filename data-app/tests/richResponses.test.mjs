import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RICH_RESPONSE_LIMITS,
  buildRichResponseExportHtml,
  findTrustedRichResponse,
  richResponseModelContext,
  sanitizeRichResponse
} from '../src/main/richResponses/index.mjs'

const validInput = {
  title: 'Quarterly comparison',
  contextText: 'North led revenue at $120,000; South followed at $95,000.',
  html: '<section class="ql-rich-section"><h2>Revenue</h2><div class="ql-rich-table-wrap"><table class="ql-rich-table"><thead><tr><th scope="col">Region</th><th class="ql-rich-number">Revenue</th></tr></thead><tbody><tr><td>North</td><td class="ql-rich-number">$120,000</td></tr></tbody></table></div></section>'
}

test('parser sanitizer keeps semantic markup and app-owned classes', () => {
  const result = sanitizeRichResponse(validInput)
  assert.equal(result.ok, true)
  assert.match(result.value.html, /<table class="ql-rich-table">/)
  assert.match(result.value.html, /scope="col"/)
  assert.match(result.value.html, /class="ql-rich-number"/)
})

test('parser sanitizer removes executable, remote, interactive, and custom styling content', () => {
  const result = sanitizeRichResponse({
    ...validInput,
    html: `<section class="ql-rich-card attacker" style="color:red" onclick="steal()">
      <script>steal()</script><style>.attacker{display:none}</style>
      <a href="https://example.com">remote</a><img src="https://example.com/x.png">
      <form><input value="secret"><button>Send</button></form>
      <p class="ql-rich-positive unknown">Safe text</p>
    </section>`
  })
  assert.equal(result.ok, true)
  assert.doesNotMatch(result.value.html, /script|style=|onclick|href=|src=|<form|<input|<button|attacker|unknown/i)
  assert.match(result.value.html, /<p class="ql-rich-positive">Safe text<\/p>/)
  assert.match(result.value.html, /\bremote\b/)
})

test('validation requires compact context and enforces strict input caps', () => {
  assert.equal(sanitizeRichResponse({ ...validInput, contextText: '' }).ok, false)
  assert.equal(sanitizeRichResponse({ ...validInput, title: 'x'.repeat(RICH_RESPONSE_LIMITS.titleChars + 1) }).ok, false)
  assert.equal(sanitizeRichResponse({ ...validInput, contextText: 'x'.repeat(RICH_RESPONSE_LIMITS.contextTextChars + 1) }).ok, false)
  assert.equal(sanitizeRichResponse({ ...validInput, html: 'x'.repeat(RICH_RESPONSE_LIMITS.sourceHtmlChars + 1) }).ok, false)
})

test('model context uses contextText and never includes stored HTML', () => {
  const block = { ...validInput, html: '<p>SECRET_HTML_ONLY_VALUE</p>' }
  const context = richResponseModelContext(block, 1000)
  assert.match(context, /Quarterly comparison/)
  assert.match(context, /North led revenue/)
  assert.doesNotMatch(context, /SECRET_HTML_ONLY_VALUE|<p>/)
})

test('trusted lookup requires exact assistant message and rich block ids', () => {
  const block = { id: 'block-1', type: 'rich_response', ...validInput }
  const messages = [{ id: 'message-1', role: 'assistant', content: [block] }]
  assert.equal(findTrustedRichResponse(messages, 'message-1', 'block-1')?.title, validInput.title)
  assert.equal(findTrustedRichResponse(messages, 'message-2', 'block-1'), null)
  assert.equal(findTrustedRichResponse(messages, 'message-1', 'block-2'), null)
  assert.equal(findTrustedRichResponse([{ ...messages[0], role: 'user' }], 'message-1', 'block-1'), null)
})

test('export document re-sanitizes the trusted fragment and owns all presentation CSS', () => {
  const document = buildRichResponseExportHtml(validInput)
  assert.match(document, /^<!DOCTYPE html>/)
  assert.match(document, /class="ql-rich-export"/)
  assert.match(document, /Quarterly comparison/)
  assert.match(document, /class="ql-rich-table"/)
})
