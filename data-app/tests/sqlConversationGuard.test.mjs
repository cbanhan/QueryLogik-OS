import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgent } from '../src/main/agent.js'

const sql = "SELECT * FROM records WHERE status = 'processing' AND updated_at <= NOW() - INTERVAL '1 hour'"
const draftHistory = [{ role: 'assistant', content: [{ type: 'tool_call', status: 'draft', sql }] }]
const resultHistory = [{ role: 'assistant', content: [{ type: 'tool_call', sql, result: { columns: ['id'], rows: [[1]], rowCount: 1 } }] }]

async function exercise(userMessage, answer, messageHistory = draftHistory, extra = {}) {
  const requests = [], events = []
  let executions = 0
  const client = { messages: { stream(request) {
    requests.push(structuredClone(request))
    return {
      async *[Symbol.asyncIterator]() { yield { type: 'content_block_delta', delta: { type: 'text_delta', text: answer } } },
      async finalMessage() { return { content: [{ type: 'text', text: answer }], stop_reason: 'end_turn', usage: {} } }
    }
  } } }
  await runAgent({ userMessage, messageHistory, schema: '', contextText: '', model: 'claude-sonnet-5-5',
    runQuery: async () => { executions++; return { columns: [], rows: [], rowCount: 0 } },
    onEvent: event => events.push(event), ...extra
  }, client)
  return { requests, events, executions }
}

for (const [question, answer] of [
  ['Okay perfect. In short this query will just pull the processing records where the updated_at field is an hour or more ago, correct?', `Correct. It selects processing records whose updated_at is at least 1 hour ago.\n\`\`\`sql\n${sql}\n\`\`\``],
  ['Why did you use LIMIT 100?', 'LIMIT 100 caps the output at 100 rows.'],
  ['Will this include duplicates?', 'For example, if a customer has 2 orders, the join can return duplicates.'],
  ['Can you walk me through it?', 'The query counts the number of orders in the last 30 days.']
]) {
  test(`SQL explanation completes without fresh execution: ${question}`, async () => {
    const result = await exercise(question, answer)
    assert.equal(result.requests.length, 1)
    assert.equal(result.executions, 0)
    assert.equal(result.events.some(e => e.type === 'error'), false)
    assert.equal(result.events.filter(e => e.type === 'text_delta').map(e => e.text).join(''), answer)
    assert.equal(result.events.at(-1).type, 'done')
  })
}

test('explanations can refer back through an intervening conversational turn', async () => {
  const result = await exercise('Can you walk me through it?', 'It limits the output to 100 rows.', [
    ...draftHistory, { role: 'user', content: 'Thanks' }, { role: 'assistant', content: [{ type: 'text', content: 'You are welcome.' }] }
  ])
  assert.equal(result.requests.length, 1)
  assert.equal(result.events.at(-1).type, 'done')
})

test('existing result explanation is exempt at both routing and completion', async () => {
  const result = await exercise('Explain these results.', 'The previous result contains 1 record.', resultHistory)
  assert.equal(result.requests.length, 1)
  assert.equal(result.events.at(-1).type, 'done')
})

for (const question of [
  'How many processing records match right now?',
  'Explain this query and run it to see how many records match.',
  'Explain these results, then refresh the current count.',
  'Okay correct, but how many records match?'
]) {
  test(`fresh or mixed request still blocks unsupported counts: ${question}`, async () => {
    const result = await exercise(question, 'There are 42 records.', resultHistory)
    assert.equal(result.requests.length, 2)
    assert.equal(result.events.some(e => e.type === 'text_delta'), false)
    assert.match(result.events.find(e => e.type === 'error').error, /could not be verified/)
    assert.match(JSON.stringify(result.requests[1].messages), /supporting query results/)
  })
}

test('unrelated unsupported database claim remains blocked', async () => {
  const result = await exercise('What is going on with processing?', 'There are 42 records.', [])
  assert.equal(result.requests.length, 2)
  assert.equal(result.events.at(-1).type, 'error')
})
