import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgent } from '../src/main/agent.js'

function mockClient(turns, requests) {
  return { messages: { stream(request) {
    requests.push(structuredClone(request))
    const toolCalls = turns[requests.length - 1] || []
    return {
      async *[Symbol.asyncIterator]() {},
      async finalMessage() {
        return { content: toolCalls.length ? toolCalls.map(([name, input], index) => ({ type: 'tool_use', id: `tool-${requests.length}-${index}`, name, input })) : [{ type: 'text', text: 'Done.' }], stop_reason: toolCalls.length ? 'tool_use' : 'end_turn', usage: {} }
      }
    }
  } } }
}

const config = { kind: 'advanced', version: 1, type: 'bar', title: 'Orders', labels: ['A', 'B'], series: [{ id: 'orders', name: 'Orders', type: 'bar', data: [4, 8] }] }

async function exercise(turns, extra = {}) {
  const requests = [], events = []
  let queries = 0
  await runAgent({
    userMessage: 'Make the chart blue.', schema: '', contextText: '', messageHistory: [],
    runQuery: async () => { queries++; return { columns: ['label', 'orders'], rows: [['A', 4], ['B', 8]], rowCount: 2 } },
    onEvent: async event => { events.push(event) },
    ...extra
  }, mockClient(turns, requests))
  return { requests, events, queries }
}

test('advanced chart creation uses query result references and awaits source registration', async () => {
  let registered = false
  const events = []
  const result = await exercise([
    [['run_sql_query', { sql: 'SELECT label, orders FROM summary' }]],
    [['render_advanced_chart', { type: 'bar', source: { resultId: 'tool-1-0', labelColumn: 'label', series: [{ id: 'orders', column: 'orders', color: 'blue' }] } }]]
  ], {
    userMessage: 'Chart orders.',
    onEvent: async event => {
      if (event.type === 'tool_result') { await new Promise(resolve => setTimeout(resolve, 5)); registered = true }
      events.push(event)
    },
    renderAdvancedChart: async input => {
      assert.equal(registered, true)
      assert.equal(input.source.resultId, 'tool-1-0')
      return { id: 'chart-1', config, revision: 1 }
    }
  })
  assert.equal(result.queries, 1)
  assert.equal(events.find(event => event.type === 'tool_result').resultId, 'tool-1-0')
  assert.equal(events.find(event => event.type === 'advanced_chart').id, 'chart-1')
  const modelResult = result.requests[1].messages.at(-1).content[0].content
  assert.match(modelResult, /Query result ID: tool-1-0/)
  assert.match(JSON.stringify(result.requests.at(-1).system), /chart-1/)
})

test('chart restyling preserves data by patch, bounds previews, and does not query SQL', async () => {
  const largeConfig = { ...config, labels: Array.from({ length: 100 }, (_, i) => String(i)), series: [{ id: 'orders', name: 'Orders', data: Array.from({ length: 100 }, (_, i) => i) }] }
  const result = await exercise([
    [['get_chart', { chartId: 'chart-1' }]],
    [['update_chart', { chartId: 'chart-1', expectedRevision: 3, patch: { series: [{ id: 'orders', color: 'green' }] } }]]
  ], {
    userMessage: 'Make the average line green.',
    model: 'claude-opus-4-6',
    charts: [{ id: 'chart-1', revision: 3, config: largeConfig }],
    getChart: async () => ({ id: 'chart-1', revision: 3, config: largeConfig }),
    updateChart: async (id, revision, patch) => {
      assert.equal(id, 'chart-1'); assert.equal(revision, 3)
      assert.deepEqual(patch, { series: [{ id: 'orders', color: 'green' }] })
      return { id, revision: 4, config: { ...largeConfig, series: [{ ...largeConfig.series[0], color: 'green' }] } }
    }
  })
  assert.equal(result.queries, 0)
  assert.notEqual(result.requests[0].tool_choice?.name, 'run_sql_query')
  const preview = JSON.parse(result.requests[1].messages.at(-1).content[0].content)
  assert.equal(preview.dataPreviewOnly, true)
  assert.equal(preview.config.series[0].data.length, 12)
  assert.equal(preview.config.series[0].pointCount, 100)
  assert.equal(result.events.find(event => event.type === 'chart_updated').revision, 4)
  const patchSchema = result.requests[0].tools.find(tool => tool.name === 'update_chart').input_schema.properties.patch
  assert.deepEqual(patchSchema.properties.series.items.required, ['id'])
})

test('chart revision errors remain tool errors rather than false success events', async () => {
  const result = await exercise([[['update_chart', { chartId: 'chart-1', expectedRevision: 1, patch: { palette: ['green'] } }]]], {
    updateChart: async () => { throw new Error('Chart changed since it was read.') }
  })
  assert.equal(result.events.some(event => event.type === 'chart_updated'), false)
  const response = result.requests[1].messages.at(-1).content[0]
  assert.equal(response.is_error, true)
  assert.match(response.content, /Chart changed/)
})

test('report schemas discriminate advanced specs and historical queries retain result IDs', async () => {
  const result = await exercise([], {
    messageHistory: [{ role: 'assistant', content: [{ type: 'tool_call', resultId: 'result-old', sql: 'SELECT 1', status: 'done', result: { columns: ['n'], rows: [[1]], rowCount: 1 } }] }]
  })
  assert.match(JSON.stringify(result.requests[0].messages), /Query result ID: result-old/)
  for (const name of ['create_report', 'update_report']) {
    const schema = result.requests[0].tools.find(tool => tool.name === name).input_schema.properties.chartSpecs.items.anyOf[1]
    assert.equal(schema.required.includes('kind'), true)
    assert.deepEqual(schema.properties.kind.enum, ['advanced'])
    const referenceSchema = result.requests[0].tools.find(tool => tool.name === name).input_schema.properties.chartSpecs.items.anyOf[2]
    assert.deepEqual(referenceSchema.required, ['chartId'])
    assert.equal(referenceSchema.additionalProperties, false)
  }
})


test('legacy saved query blocks expose their stable block ID for source binding', async () => {
  const result = await exercise([], {
    messageHistory: [{ role: 'assistant', content: [{ id: 'block-legacy-query', type: 'tool_call', sql: 'SELECT 1', status: 'done', result: { columns: ['n'], rows: [[1]], rowCount: 1 } }] }]
  })
  assert.match(JSON.stringify(result.requests[0].messages), /Query result ID: block-legacy-query/)
})


test('report creation passes chart references intact instead of sampled chart data', async () => {
  let received
  const result = await exercise([[['create_report', { title: 'Orders report', summary: 'Purchase activity', html: '<p>Purchase activity</p>', chartSpecs: [{ chartId: 'chart-1' }] }]]], {
    userMessage: 'Put that chart into a report.',
    createReport: async input => { received = input; return { id: 'report-1', title: input.title, version: 1 } }
  })
  assert.deepEqual(received.chartSpecs, [{ chartId: 'chart-1' }])
  assert.equal(result.queries, 0)
  assert.equal(result.events.some(event => event.type === 'report_created'), true)
})

const completedChartHistory = [
  { role: 'user', content: 'Chart orders.' },
  { role: 'assistant', content: [
    { id: 'chart-1', type: 'advanced_chart', revision: 1, config },
    { type: 'text', content: 'Here is the orders chart.' }
  ] }
]

for (const userMessage of [
  'Thank you for your help.', 'Okay, that’s perfect.', 'Looks good!',
  'Awesome I appreciate that.', 'That is perfect now.',
  'All good, we’re done.', 'Why did you render that again?'
]) {
  test(`conversational follow-up does not force SQL: ${userMessage}`, async () => {
    const result = await exercise([], {
      userMessage, model: 'claude-sonnet-5', messageHistory: completedChartHistory,
      charts: [{ id: 'chart-1', revision: 1, config }]
    })
    assert.equal(result.requests.length, 1)
    assert.equal(result.requests[0].tool_choice, undefined)
    assert.equal(result.queries, 0)
    assert.equal(result.events.some(event => ['advanced_chart', 'chart_updated'].includes(event.type)), false)
    const system = result.requests[0].system.map(block => block.text).join('\n')
    assert.match(system, /Interpret the latest user message in context/)
    assert.match(system, /with no tools/)
  })
}

test('chart history is completed app output, not assistant-authored metadata or missing work', async () => {
  const result = await exercise([], { userMessage: 'Looks good.', messageHistory: completedChartHistory,
    charts: [{ id: 'chart-1', revision: 1, config }] })
  const request = result.requests[0]
  const record = request.messages.find(message => typeof message.content === 'string' && message.content.includes('Application history record'))
  assert.equal(record.role, 'user')
  assert.match(record.content, /successfully rendered and saved/)
  assert.match(record.content, /chart-1/)
  assert.doesNotMatch(record.content, /\[4,8\]/)
  const assistantText = JSON.stringify(request.messages.filter(message => message.role === 'assistant'))
  assert.doesNotMatch(assistantText, /Editable chart:|chart-1/)
  assert.match(assistantText, /Here is the orders chart/)
  assert.equal(request.messages.at(-1).content, 'Looks good.')
})

test('gratitude plus a new data request still runs SQL and renders the requested chart', async () => {
  let renders = 0
  const result = await exercise([
    [['run_sql_query', { sql: 'SELECT label, orders FROM summary' }]],
    [['render_advanced_chart', { type: 'bar', source: { resultId: 'tool-1-0', labelColumn: 'label', series: [{ id: 'orders', column: 'orders' }] } }]]
  ], {
    userMessage: 'Perfect, now show the total orders for June in a chart.',
    model: 'claude-sonnet-5', messageHistory: completedChartHistory,
    charts: [{ id: 'chart-1', revision: 1, config }],
    renderAdvancedChart: async () => { renders++; return { id: 'chart-2', config, revision: 1 } }
  })
  assert.equal(result.requests[0].tool_choice?.name, 'run_sql_query')
  assert.equal(result.queries, 1)
  assert.equal(renders, 1)
})

test('gratitude plus a styling request still edits the existing chart without SQL', async () => {
  let edits = 0
  const result = await exercise([
    [['update_chart', { chartId: 'chart-1', expectedRevision: 1, patch: { palette: ['green'] } }]]
  ], {
    userMessage: 'Thanks, make the line green.', model: 'claude-sonnet-5',
    messageHistory: completedChartHistory, charts: [{ id: 'chart-1', revision: 1, config }],
    updateChart: async () => { edits++; return { id: 'chart-1', revision: 2, config } }
  })
  assert.equal(result.requests[0].tool_choice, undefined)
  assert.equal(result.queries, 0)
  assert.equal(edits, 1)
})
