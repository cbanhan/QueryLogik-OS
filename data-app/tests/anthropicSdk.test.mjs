import test from 'node:test'
import assert from 'node:assert/strict'
import Anthropic from '@anthropic-ai/sdk'
import { runAgent, runSchemaAgent } from '../src/main/agent.js'

function response(model, block) {
  const tool = block.type === 'tool_use'
  const events = [
    { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' }
  ]
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
}
for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5']) {
  for (const planner of [false, true]) {
    test(`real SDK with ${model} completes ${planner ? 'schema' : 'SQL'} tool loop`, async () => {
      const requests = [], events = []
      const client = new Anthropic({ apiKey: 'test-placeholder', maxRetries: 0, fetch: async (url, init) => {
        const headers = new Headers(init.headers)
        assert.equal(headers.get('anthropic-version'), '2026-10-21')
        assert.equal(headers.get('authorization'), 'Bearer test-placeholder')
        const body = JSON.parse(init.body)
        for (const removed of ['temperature', 'top_p', 'top_k']) assert.equal(body[removed], undefined)
        requests.push(body)
        assert.equal(body.model, model)
        return response(model, requests.length === 1
          ? { type: 'tool_use', id: 'tool_test', name: planner ? 'update_schema_plan' : 'run_sql_query', input: planner ? { tables: [] } : { sql: 'SELECT 1 AS n' } }
          : { type: 'text', text: 'Done.' })
      } })
      let queries = 0
      await (planner ? runSchemaAgent : runAgent)({ userMessage: 'Run the requested tool.', schema: '', contextText: '', currentPlan: { tables: [] }, messageHistory: [], model, onEvent: e => events.push(e), runQuery: async sql => { assert.equal(sql, 'SELECT 1 AS n'); queries++; return { columns: ['n'], rows: [[1]], rowCount: 1 } } }, client)
      assert.equal(requests.length, 2)
      assert.equal(queries, planner ? 0 : 1)
      assert.equal(requests[1].messages.at(-1).content[0].tool_use_id, 'tool_test')
      assert.equal(events.at(-1).type, 'done')
      assert.ok(events.some(e => e.type === 'text_delta' && e.text === 'Done.'))
    })
  }
}
test('real SDK model-list validation preserves authentication status', async () => {
  const client = new Anthropic({ apiKey: 'test-placeholder', maxRetries: 0, fetch: async url => {
    assert.match(String(url), /\/v1\/models\?limit=1/)
    return Response.json({ type: 'error', error: { type: 'authentication_error', message: 'Invalid key' } }, { status: 401 })
  } })
  await assert.rejects(client.models.list({ limit: 1 }, { timeout: 1000 }), e => e.status === 401)
})
test('real SDK streaming respects cancellation', async () => {
  const controller = new AbortController()
  controller.abort()
  const client = new Anthropic({ apiKey: 'test-placeholder', maxRetries: 0, fetch: async () => { throw new Error('Aborted request must not fetch') } })
  const stream = client.messages.stream({ model: 'claude-sonnet-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'Hello' }] }, { signal: controller.signal })
  await assert.rejects(stream.finalMessage(), e => e instanceof Anthropic.APIUserAbortError)
})
