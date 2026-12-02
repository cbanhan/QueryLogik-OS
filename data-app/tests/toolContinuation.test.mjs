import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgent, runSchemaAgent } from '../src/main/agent.js'

for (const [name, run, limit] of [['chat', runAgent, 20], ['planner', runSchemaAgent, 10]]) {
  async function exercise({ rounds, stopAtLimit = false }) {
    const requests = [], events = []
    const controller = new AbortController()
    let executed = 0
    const client = { messages: { stream(request) {
      requests.push(structuredClone(request))
      const index = requests.length
      const content = index <= rounds
        ? [{ type: 'thinking', thinking: '', signature: `signature-${index}` }, {
            type: 'tool_use', id: `tool-${index}`,
            name: name === 'chat' ? 'run_sql_query' : 'update_schema_plan',
            input: name === 'chat' ? { sql: 'SELECT 1' } : { tables: [], relationships: [] }
          }]
        : [{ type: 'text', text: 'Finished.' }]
      return {
        async *[Symbol.asyncIterator]() {},
        async finalMessage() {
          return { content, stop_reason: index <= rounds ? 'tool_use' : 'end_turn', usage: {} }
        }
      }
    } } }
    const start = Date.now()
    await run({
      userMessage: 'Analyze the data.', schema: '', currentPlan: { tables: [], relationships: [] },
      contextText: '', messageHistory: [], signal: controller.signal,
      runQuery: async () => {
        executed++
        if (stopAtLimit && executed === limit) setTimeout(() => controller.abort(), 30)
        return { columns: ['value'], rows: [{ value: 1 }], rowCount: 1 }
      },
      onEvent: event => {
        events.push(event)
        if (name === 'planner' && event.type === 'schema_plan') {
          executed++
          if (stopAtLimit && executed === limit) setTimeout(() => controller.abort(), 30)
        }
      }
    }, client)
    return { requests, events, executed, elapsed: Date.now() - start }
  }

  test(`${name} continues silently after three seconds with prior tool results intact`, async () => {
    const { requests, events, executed, elapsed } = await exercise({ rounds: limit })
    assert.ok(elapsed >= 2900)
    assert.equal(requests.length, limit + 1)
    assert.equal(executed, limit)
    const continued = requests.at(-1).messages
    assert.equal(continued.filter(message => message.role === 'assistant').length, limit)
    assert.equal(continued.at(-2).content[0].signature, `signature-${limit}`)
    assert.equal(continued.at(-1).content[0].tool_use_id, `tool-${limit}`)
    assert.match(continued.at(-1).content.at(-1).text, /Continue working on the original request/)
    assert.equal(events.some(event => event.type === 'error'), false)
    assert.equal(events.at(-1).type, 'done')
    assert.equal(JSON.stringify(events).includes('automatic continuation'), false)
  })

  test(`${name} Stop cancels the continuation wait without another request or error`, async () => {
    const { requests, events, elapsed } = await exercise({ rounds: limit, stopAtLimit: true })
    assert.equal(requests.length, limit)
    assert.ok(elapsed < 2000)
    assert.equal(events.at(-1).type, 'stopped')
    assert.equal(events.some(event => ['error', 'done'].includes(event.type)), false)
  })

  test(`${name} reports an error only after the continuation batch is exhausted`, async () => {
    const { requests, events } = await exercise({ rounds: limit * 2 })
    assert.equal(requests.length, limit * 2)
    assert.equal(events.filter(event => event.type === 'error').length, 1)
    assert.match(events.at(-1).error, /after automatically continuing/)
    const instructions = requests.at(-1).messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
      .filter(block => block.type === 'text' && block.text.includes('automatic continuation'))
    assert.equal(instructions.length, 1)
  })
}
