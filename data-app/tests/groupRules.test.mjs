import test from 'node:test'
import assert from 'node:assert/strict'
import { groupRuleSettings, groupRulesView, updateGroupRuleSettings, updateMemberRules, createGroupRuleSession } from '../src/main/groupRules.mjs'
import { runAgent } from '../src/main/agent.js'

function fixture() {
  return {
    store: { savedConnections: [{ id: 'a', type: 'postgres', name: 'Customers' }, { id: 'b', type: 'mysql', name: 'Orders' }, { id: 'outside', type: 'postgres' }, { id: 'g', type: 'group', connections: ['a', 'b'], name: 'Joined' }] },
    contexts: { 'group:g': 'Match customer email to order email. Never match local IDs.', 'connection:a': 'Exclude inactive customers.\n\n## Changelog\n[2026-01-01] Finding: preserved', 'connection:b': 'Amounts are in cents.' }
  }
}

test('legacy groups stay off; new groups default on; edits preserve opt-outs', () => {
  const { store, contexts } = fixture()
  const before = JSON.stringify(contexts)
  const group = store.savedConnections.at(-1)
  assert.equal(groupRuleSettings(group).enabled, false)
  assert.equal(groupRuleSettings(group, true).enabled, true)
  updateGroupRuleSettings(store, 'group:g', { enabled: true })
  updateGroupRuleSettings(store, 'group:g', { memberId: 'a', inherit: false })
  assert.deepEqual(groupRulesView(store, contexts, 'group:g').members.map(m => m.inherited), [false, true])
  assert.deepEqual(groupRuleSettings({ ...group, connections: ['a', 'b'] }).excludedMemberIds, ['a'])
  assert.deepEqual(groupRuleSettings({ ...group, connections: ['b'] }).excludedMemberIds, [])
  updateGroupRuleSettings(store, 'group:g', { enabled: false })
  assert.equal(groupRulesView(store, contexts, 'group:g').members.some(m => m.inherited), false)
  assert.equal(JSON.stringify(contexts), before)
})

test('live sources preserve changelogs, reject stale edits and enforce membership', () => {
  const { store, contexts } = fixture()
  const original = groupRulesView(store, contexts, 'group:g').members[0].rules
  assert.equal(original, 'Exclude inactive customers.')
  updateMemberRules(store, contexts, 'group:g', 'a', 'Current rule', original)
  assert.equal(groupRulesView(store, contexts, 'group:g').members[0].rules, 'Current rule')
  assert.match(contexts['connection:a'], /Finding: preserved/)
  assert.match(contexts['group:g'], /Never match local IDs/)
  assert.throws(() => updateMemberRules(store, contexts, 'group:g', 'a', 'Stale', original), /changed/)
  assert.throws(() => updateMemberRules(store, contexts, 'group:g', 'outside', 'Overwrite', ''), /not a member/)
  assert.throws(() => groupRulesView(store, contexts, 'connection:a'), /not found/)
  assert.throws(() => updateGroupRuleSettings(store, 'group:g', { memberId: 'outside', inherit: true }), /Invalid/)
})

test('full selected rules load only on the next request, and reset each turn', () => {
  const members = [{ id: 'a', name: 'A', inherited: true, rules: 'Long critical exception\n'.repeat(2000) }, { id: 'b', name: 'B', inherited: true, rules: 'B_ONLY_RULE' }]
  const session = createGroupRuleSession(members)
  assert.equal(JSON.stringify(session.promptBlocks()).includes('Long critical exception'), false)
  assert.throws(() => session.assertReady('a'), /Load/)
  session.load('a')
  assert.throws(() => session.assertReady('a'), /Load/)
  const blocks = session.promptBlocks()
  assert.ok(blocks[1].text.endsWith(members[0].rules))
  assert.equal(JSON.stringify(blocks).includes('B_ONLY_RULE'), false)
  session.assertReady('a')
  assert.throws(() => session.assertReady('b'), /Load/)
  assert.throws(() => session.load('outside'), /not an enabled/)
  assert.throws(() => createGroupRuleSession(members).assertReady('a'), /Load/)
})

const call = (id, name, input) => ({ type: 'tool_use', id, name, input })
function scriptedClient(turns, requests) {
  return { messages: { stream(request) {
    requests.push(structuredClone(request))
    const content = turns.shift()
    assert.ok(content, 'agent requested an unexpected extra iteration')
    return {
      async *[Symbol.asyncIterator]() {},
      async finalMessage() { return { content, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: {} } }
    }
  } } }
}

async function exerciseAgent({ enabled = true, turns, model, userMessage = 'Look up customers and their orders.' }) {
  const { store, contexts } = fixture()
  updateGroupRuleSettings(store, 'group:g', { enabled })
  const requests = [], executions = [], events = []
  await runAgent({
    model, userMessage, schema: 'Customers and Orders schemas', contextText: contexts['group:g'], messageHistory: [],
    groupDatabases: [{ id: 'a', name: 'Customers' }, { id: 'b', name: 'Orders', dbType: 'mysql' }],
    memberRules: groupRulesView(store, contexts, 'group:g').members,
    onEvent: event => events.push(event),
    runQuery: async (databaseId, sql) => { executions.push({ databaseId, sql }); return { columns: ['email'], rows: [{ email: 'a@example.com' }], rowCount: 1 } }
  }, scriptedClient(turns, requests))
  return { requests, executions, events }
}

test('agent blocks unloaded and same-batch SQL, then permits cross-database queries after rules are presented', async () => {
  const query = (id, db) => call(id, 'run_sql_query', { databaseId: db, sql: 'SELECT email FROM customers' })
  const { requests, executions } = await exerciseAgent({ turns: [
    [query('early', 'a')],
    [call('load_a', 'load_database_rules', { databaseId: 'a' }), query('same_batch', 'a')],
    [query('ready_a', 'a'), call('load_b', 'load_database_rules', { databaseId: 'b' }), query('early_b', 'b')],
    [query('ready_b', 'b')],
    [{ type: 'text', text: 'Finished.' }]
  ] })
  assert.deepEqual(executions.map(item => item.databaseId), ['a', 'b'])
  for (const request of requests) assert.ok(request.system.some(block => block.text.includes('Never match local IDs.')))
  assert.ok(!JSON.stringify(requests[0].system).includes('Exclude inactive customers.'))
  assert.ok(JSON.stringify(requests[2].system).includes('Exclude inactive customers.'))
  assert.ok(!JSON.stringify(requests[2].system).includes('Amounts are in cents.'))
  assert.ok(JSON.stringify(requests[3].system).includes('Amounts are in cents.'))
  assert.ok(!JSON.stringify(requests.at(-1).messages).includes('Exclude inactive customers.'))
  assert.ok(requests.every(request => request.system.filter(block => block.cache_control).length <= 4))
})

test('legacy groups keep their SQL path and do not expose rule loading', async () => {
  const { requests, executions } = await exerciseAgent({ enabled: false, turns: [[call('sql', 'run_sql_query', { databaseId: 'a', sql: 'SELECT 1' })], [{ type: 'text', text: 'Finished.' }]] })
  assert.equal(executions.length, 1)
  assert.ok(!requests[0].tools.some(tool => tool.name === 'load_database_rules'))
})

test('SQL drafts also require presented member rules', async () => {
  const draft = id => call(id, 'draft_sql_query', { databaseId: 'a', sql: 'SELECT 1', summary: 'Manual query' })
  const { events, executions } = await exerciseAgent({ userMessage: 'Draft SQL for me.', turns: [[draft('early')], [call('load', 'load_database_rules', { databaseId: 'a' }), draft('same_batch')], [draft('ready')], [{ type: 'text', text: 'Drafted.' }]] })
  assert.equal(events.filter(event => event.type === 'sql_draft').length, 1)
  assert.equal(executions.length, 0)
})

for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-sonnet-5']) {
  test(`${model} routes SQL with compatible tool selection and preserves thinking blocks`, async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'test-signature' }
    const { requests, executions } = await exerciseAgent({
      enabled: false, model, userMessage: 'How many customers are there?',
      turns: [
        [thinking, call('query', 'run_sql_query', { databaseId: 'a', sql: 'SELECT count(*) FROM customers' })],
        [{ type: 'text', text: 'Finished.' }]
      ]
    })
    assert.equal(executions.length, 1)
    if (model === 'claude-sonnet-5') {
      assert.deepEqual(requests[0].tool_choice, { type: 'tool', name: 'run_sql_query' })
    } else {
      assert.equal(requests[0].tool_choice, undefined)
      assert.ok(requests[0].system.some(block => block.text.includes('For this request, call run_sql_query')))
    }
    assert.deepEqual(requests[1].messages.find(message => message.role === 'assistant').content[0], thinking)
  })
}
