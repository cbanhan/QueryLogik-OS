import test from 'node:test'
import assert from 'node:assert/strict'
import { appendChartReference, buildChartLookup } from '../src/shared/chartReferences.mjs'
import { chartCatalog, findChart } from '../src/main/charts/session.mjs'

const chart = () => ({ id: 'chart-1', type: 'advanced_chart', revision: 1,
  config: { title: 'Sales', type: 'bar', series: [{ id: 'sales', name: 'Sales', data: [10, 20] }] } })

test('edited chart redisplay survives reload and resolves canonical export identity and later edits', () => {
  const original = chart()
  const messages = [{ id: 'original-message', role: 'assistant', content: [original] }]
  const reply = []
  appendChartReference(reply, original.id, 'reference-1')
  messages.push({ id: 'latest-message', role: 'assistant', content: reply })
  const restored = JSON.parse(JSON.stringify(messages))
  const canonical = findChart(restored, [], original.id)
  canonical.config.title = 'Updated sales'
  canonical.revision = 2
  const resolved = buildChartLookup(restored).get(reply[0].chartId)
  assert.equal(resolved.block, canonical)
  assert.equal(resolved.messageId, 'original-message')
  assert.equal(resolved.block.config.title, 'Updated sales')
  assert.equal(chartCatalog(restored).length, 1)
  assert.equal(reply[0].config, undefined)
})

test('multiple edits in one reply reuse one reference; distinct charts get separate references', () => {
  const reply = [{ type: 'text', content: 'Updated.' }]
  const first = appendChartReference(reply, 'chart-1', 'ref-1')
  assert.equal(appendChartReference(reply, 'chart-1', 'ref-2'), first)
  appendChartReference(reply, 'chart-2', 'ref-3')
  assert.equal(reply.length, 3)
})

test('same-turn charts update in place and lookups remain isolated to the current chat', () => {
  const original = chart()
  const pending = [original]
  assert.equal(appendChartReference(pending, original.id, 'ref'), null)
  assert.equal(pending.length, 1)
  assert.equal(buildChartLookup([], pending).get(original.id).block, original)
  assert.equal(buildChartLookup([], pending).get(original.id).messageId, undefined)
  assert.equal(buildChartLookup([]).has(original.id), false)
})
