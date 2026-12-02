import test from 'node:test'
import assert from 'node:assert/strict'
import { connectToD1, validateD1Credentials } from '../src/main/d1.mjs'
import { createConnectionProfile, parseConnectionProfile } from '../src/main/connectionProfiles.mjs'
import { readFileSync } from 'node:fs'

const credentials = { accountId: 'a'.repeat(32), databaseId: '12345678-1234-1234-1234-123456789abc', password: 'secret-token' }
const reply = (columns = ['value'], rows = [[1]]) => ({ ok: true, status: 200, json: async () => ({ success: true, result: [{ success: true, results: { columns, rows }, meta: { changes: 0 } }] }) })

test('D1 validates IDs and requires a token before contacting Cloudflare', async () => {
  let calls = 0
  await assert.rejects(connectToD1({ ...credentials, accountId: '../bad' }, () => calls++), /Account ID/)
  assert.equal(calls, 0)
  assert.throws(() => validateD1Credentials({ ...credentials, databaseId: 'name' }), /Database ID/)
  assert.throws(() => validateD1Credentials({ ...credentials, password: '' }), /API token/)
})

test('D1 uses the fixed HTTPS raw endpoint and preserves duplicate and empty columns', async () => {
  const requests = []
  const client = await connectToD1(credentials, async (url, options) => { requests.push({ url, options }); return requests.length === 2 ? reply(['id', 'id'], [[1, 2]]) : reply(['value'], []) })
  assert.deepEqual(await client.execute('SELECT ?, ?', ['one', 'two']), { columns: ['id', 'id'], rows: [[1, 2]], rowCount: 1 })
  assert.match(requests[0].url, /^https:\/\/api.cloudflare.com\/client\/v4\/accounts\/[a-f0-9]+\/d1\/database\/[a-f0-9-]+\/raw$/)
  assert.equal(requests[0].options.headers.Authorization, 'Bearer secret-token')
  assert.equal(requests[0].options.redirect, 'error')
  assert.deepEqual(JSON.parse(requests[1].options.body).params, ['one', 'two'])
  assert.deepEqual(await client.execute('SELECT 1 WHERE 0'), { columns: ['value'], rows: [], rowCount: 0 })
  client.close()
  await assert.rejects(client.execute('SELECT 1'), /closed/)
})

for (const [status, message] of [[401, /authentication/], [403, /permissions/], [404, /not found/], [429, /rate limit/]]) {
  test(`D1 gives actionable HTTP ${status} errors without retries`, async () => {
    let calls = 0
    await assert.rejects(connectToD1(credentials, async () => { calls++; return { status } }), message)
    assert.equal(calls, 1)
  })
}

test('D1 redacts provider errors and rejects malformed result envelopes', async () => {
  await assert.rejects(connectToD1(credentials, async () => ({ ok: true, status: 200, json: async () => ({ success: false, errors: [{ message: 'bad secret-token' }] }) })), error => !error.message.includes(credentials.password) && error.message.includes('[REDACTED]'))
  await assert.rejects(connectToD1(credentials, async () => reply(['id'], [[1, 2]])), /invalid query result/)
})

test('D1 cancellation aborts HTTP without claiming remote rollback', async () => {
  let calls = 0
  const client = await connectToD1(credentials, async (_, options) => {
    if (++calls === 1) return reply()
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  })
  const pending = client.execute('UPDATE example SET value = 2')
  client.cancel()
  await assert.rejects(pending, /Remote execution may still complete/)
  assert.equal(calls, 2)
})

test('D1 profiles preserve credentials and omit unexpected fields', () => {
  const connection = { type: 'd1', name: 'Example', ...credentials, id: 'local', passwordEncrypted: 'local' }
  assert.deepEqual(parseConnectionProfile(JSON.stringify(createConnectionProfile(connection))), { type: 'd1', name: 'Example', ...credentials })
})

// Run actual db.js functions with driver imports removed; D1 needs no native driver.
const source = readFileSync(new URL('../src/main/db.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace('const { Client } = pg', '').replace(/export /g, '')
const db = new Function(`${source}; return { runQuery, runQueryUnrestricted, getSchemaTree, getTableSchema }`)()
test('D1 agent rejects batches and mutation CTEs while manual SQL remains available', async () => {
  const executed = []
  const client = { _dbType: 'd1', execute: async sql => { executed.push(sql); return {} } }
  for (const sql of ['SELECT 1; DELETE FROM users', 'WITH x AS (SELECT 1) UPDATE users SET a=1', 'SELECT 1; PRAGMA user_version=2', 'SELECT 1; REPLACE INTO users VALUES (1)', "SELECT '--'; DELETE FROM users", "SELECT '/*'; DELETE FROM users; SELECT '*/'"]) await assert.rejects(db.runQuery(client, sql), /read-only/)
  await db.runQuery(client, 'SELECT 1;')
  await db.runQueryUnrestricted(client, 'UPDATE users SET a=1')
  assert.equal(executed.length, 2)
})

test('shared SQLite metadata readers support asynchronous D1 results', async () => {
  const client = { _dbType: 'd1', prepare: sql => ({ all: async () => {
    if (sql.includes('SELECT name, type')) return [{ name: 'users', type: 'table' }]
    if (sql.includes('table_info')) return [{ name: 'id', type: 'INTEGER', notnull: 1, pk: 1, dflt_value: null }]
    if (sql.includes('SELECT type')) return [{ type: 'table' }]
    return []
  } }) }
  const tree = await db.getSchemaTree(client, 'd1')
  assert.equal(tree[0].columns[0].name, 'id')
  const detail = await db.getTableSchema(client, { name: 'users' }, 'd1')
  assert.deepEqual(detail.primaryKey.columns, ['id'])
})
