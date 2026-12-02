import test from 'node:test'
import assert from 'node:assert/strict'
import { chartCatalog, findChart, resolveChartInput, reviseChart } from '../src/main/charts/session.mjs'

const query = { id: 'qblock', type: 'tool_call', resultId: 'q1', result: { columns: ['month', 'sales'], rows: [['Jan','10'],['Feb','20']], rowCount: 2 } }
const messages = [{ role: 'assistant', content: [query] }]
const input = { type: 'bar', title: 'Sales', source: { resultId: 'q1', labelColumn: 'month', series: [{ id: 'sales', name: 'Sales', column: 'sales' }] } }

test('binds exact saved query values without model reconstruction', () => {
  const config = resolveChartInput(input, messages, [])
  assert.deepEqual(config.labels, ['Jan','Feb'])
  assert.deepEqual(config.series[0].data, [10,20])
  assert.throws(() => resolveChartInput(input, [], []), /not found/)
  assert.throws(() => resolveChartInput({ ...input, series: [] }, messages, []), /either/)
})

test('rejects incomplete sources and unsafe numeric values', () => {
  const incomplete = structuredClone(messages)
  incomplete[0].content[0].result.rowCount = 3
  assert.throws(() => resolveChartInput(input, incomplete, []), /incomplete/)
  incomplete[0].content[0].result.rowCount = 2
  incomplete[0].content[0].result.rows[0][1] = '9007199254740993'
  assert.throws(() => resolveChartInput(input, incomplete, []), /unsafe/)
})

test('revision checked style patches preserve original data and chart identity', () => {
  const config = resolveChartInput(input, messages, [])
  const block = { id: 'c1', type: 'advanced_chart', revision: 1, config }
  const history = [{ role:'assistant', content:[block] }]
  assert.equal(findChart(history, [], 'c1'), block)
  assert.throws(() => findChart([], [], 'c1'), /not found/)
  const updated = reviseChart(block, 1, { series: [{ id:'sales', color:'#008800' }] })
  assert.equal(updated.id, 'c1')
  assert.equal(updated.revision, 2)
  assert.deepEqual(updated.config.series[0].data, [10,20])
  assert.equal(block.revision, 1)
  assert.equal(chartCatalog(history)[0].id, 'c1')
  assert.throws(() => reviseChart(updated, 1, {}), /changed/)
})
