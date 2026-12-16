import test from 'node:test'
import assert from 'node:assert/strict'
import { sqlDraftCheckMode, buildSqlDraftCheckPrompt, resolveSqlDraftCheck } from '../src/shared/sqlDraftChecks.mjs'
import { runAgent } from '../src/main/agent.js'

test('read-only drafts and quoted mutation words get Test Query', () => {
  for (const sql of ['SELECT 1', '-- update table\nSELECT 1;', "SELECT 'delete from users; create table x'", 'WITH x AS (SELECT 1) SELECT * FROM x', 'SELECT "update" FROM `delete`', 'SELECT 1; SELECT 2;']) assert.equal(sqlDraftCheckMode(sql), 'test', sql)
})
test('mutations, mixed scripts and uncertain SQL get Verify Change', () => {
  for (const sql of ['', 'CREATE INDEX idx ON t (id)', 'UPDATE t SET n=n+1', 'SELECT 1; DELETE FROM t', 'WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x', 'SELECT * INTO new_table FROM t', 'SELECT * FROM t FOR UPDATE', 'PRAGMA user_version=2', 'SELECT 1; COMMIT', 'SELECT 1 /*! INTO OUTFILE "/tmp/x" */', "SELECT 'unterminated", 'SELECT $$literal$$', 'CALL proc()']) assert.equal(sqlDraftCheckMode(sql), 'verify', sql)
})
test('lookup binds to a saved draft and rejects missing or removed group targets', () => {
  const block = { id: 'b', type: 'tool_call', status: 'draft', sql: 'CREATE INDEX i ON t(id)', databaseId: 'a' }
  const messages = [{ id: 'm', role: 'assistant', content: [block] }]
  const ref = { messageId: 'm', blockId: 'b', sql: 'DELETE FROM t' }
  assert.equal(resolveSqlDraftCheck(messages, ref, [{ id: 'a' }]).sql, block.sql)
  assert.throws(() => resolveSqlDraftCheck(messages, ref, [{ id: 'other' }]), /target database/)
  assert.throws(() => resolveSqlDraftCheck(messages, { ...ref, messageId: 'other' }), /no longer available/)
  assert.throws(() => resolveSqlDraftCheck([{ ...messages[0], content: [{ ...block, databaseId: null }] }], ref, [{ id: 'a' }]), /target database/)
  assert.match(buildSqlDraftCheckPrompt(block), /Do not execute or replay/)
  assert.match(buildSqlDraftCheckPrompt(block), /without a baseline/)
})

const call = (name, input) => ({ type: 'tool_use', id: Math.random().toString(), name, input })
async function exercise(turns, extra = {}) {
  const requests = [], executions = [], events = []
  const client = { messages: { stream(request) {
    requests.push(structuredClone(request))
    const content = turns.shift() || [{ type: 'text', text: 'Unable to verify.' }]
    return { async *[Symbol.asyncIterator]() {}, async finalMessage() { return { content, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: {} } } }
  } } }
  const draft = { sql: 'CREATE INDEX i ON t(id)', databaseId: 'a', mode: 'verify' }
  await runAgent({ userMessage: buildSqlDraftCheckPrompt(draft), sqlCheck: draft, schema: '', contextText: '', messageHistory: [], model: 'claude-opus-4-6', groupDatabases: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], runQuery: async (...args) => { executions.push(args); return { columns: ['n'], rows: [[1]], rowCount: 1 } }, onEvent: evt => events.push(evt), ...extra }, client)
  return { requests, executions, events }
}
test('verification routes to read-only SQL instead of drafting the original DDL again', async () => {
  const result = await exercise([[call('run_sql_query', { databaseId: 'a', sql: 'SELECT 1 FROM pg_indexes' })]])
  assert.equal(result.requests[0].tool_choice.name, 'run_sql_query')
  assert.deepEqual(result.requests[0].tools.map(t => t.name), ['run_sql_query'])
  assert.equal(result.executions.length, 1)
})
test('checks reject writes, mixed scripts, wrong databases and unexpected tools', async () => {
  const result = await exercise([[
    call('run_sql_query', { databaseId: 'a', sql: 'CREATE INDEX i ON t(id)' }),
    call('run_sql_query', { databaseId: 'a', sql: 'SELECT 1; DELETE FROM t' }),
    call('run_sql_query', { databaseId: 'b', sql: 'SELECT 1' }),
    call('draft_sql_query', { databaseId: 'a', sql: 'DELETE FROM t' })
  ]])
  assert.equal(result.executions.length, 0)
  assert.equal(result.events.filter(e => e.type === 'tool_error').length, 3)
  assert.equal(result.events.some(e => e.type === 'sql_draft'), false)
})
test('Haiku 5.5 accepts forced read-only checks', async () => {
  const result = await exercise([], { model: 'claude-haiku-5-5' })
  assert.deepEqual(result.requests[0].tool_choice, { type: 'tool', name: 'run_sql_query' })
})
for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5']) {
  test(`${model} requires fresh inspection with automatic tool selection`, async () => {
    const result = await exercise([], { model })
    assert.match(result.requests[0].system.at(-1).text, /call run_sql_query before answering/)
    assert.equal(result.requests.length, 2)
    assert.equal(result.requests[0].tool_choice, undefined)
    assert.match(result.events.find(e => e.type === 'error').error, /no fresh database check/)
  })
}
test('group drafts carry their target even without inherited rules', async () => {
  const result = await exercise([[call('draft_sql_query', { databaseId: 'b', sql: 'CREATE INDEX i ON t(id)', summary: 'Index' })]], { sqlCheck: null, userMessage: 'Create an index on t.' })
  const schema = result.requests[0].tools.find(t => t.name === 'draft_sql_query').input_schema
  assert.ok(schema.required.includes('databaseId'))
  assert.equal(result.events.find(e => e.type === 'sql_draft').databaseId, 'b')
})
test('read-only testing executes the original query and retains database errors', async () => {
  const sql = 'SELECT missing_column FROM t'
  const result = await exercise([[call('run_sql_query', { sql })]], {
    sqlCheck: { sql, mode: 'test' }, groupDatabases: [], userMessage: buildSqlDraftCheckPrompt({ sql }),
    runQuery: async query => { assert.equal(query, sql); throw new Error('column missing_column does not exist') }
  })
  assert.match(result.events.find(e => e.type === 'tool_error').error, /missing_column/)
})
test('verification retains inherited-rule consultation before executing', async () => {
  const query = () => call('run_sql_query', { databaseId: 'a', sql: 'SELECT 1' })
  const result = await exercise([
    [query()],
    [call('load_database_rules', { databaseId: 'a' }), query()],
    [query()]
  ], { memberRules: [{ id: 'a', name: 'A', inherited: true, rules: 'Use the public schema.' }] })
  assert.equal(result.executions.length, 1)
  assert.equal(result.events.filter(e => e.type === 'tool_error').length, 2)
})
