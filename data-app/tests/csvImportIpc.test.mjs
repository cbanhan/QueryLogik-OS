import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerCsvImport } from '../src/main/csvImport/ipc.mjs'

async function harness() {
  const directory = await mkdtemp(join(tmpdir(), 'ql-csv-test-'))
  const path = join(directory, 'players.csv')
  await writeFile(path, 'id\n1\n2')
  const handlers = {}, table = { schema: 'public', name: 'players', dbType: 'postgres' }
  let context = { scopeKey: 'connection:one', intent: 1, tables: [table] }, inserts = 0, connections = 0
  const sender = { id: 1, once() {}, isDestroyed: () => false, send() {} }
  registerCsvImport({
    ipcMain: { handle(name, handler) { handlers[name] = handler } },
    BrowserWindow: { fromWebContents() {} }, dialog: { async showOpenDialog() { return { filePaths: [path] } } },
    getContext: () => context,
    async openClient() { connections++; return { async query(sql, values) {
      if (sql.includes('information_schema.tables')) return { rows: [{ table_type: 'BASE TABLE' }] }
      if (sql.includes('information_schema.columns')) return { rows: [{ column_name: 'id', data_type: 'integer', is_nullable: 'NO', column_default: null, character_maximum_length: null, is_identity: 'NO', is_generated: 'NEVER' }] }
      if (sql.startsWith('INSERT')) { inserts++; return { rowCount: values.length } }
      return { rows: [] }
    } } }, closeClient: async () => {}, cancelQuery: async () => {}
  })
  return { call: (name, payload, event = { sender }) => handlers[`csv:${name}`](event, payload), table, inserts: () => inserts, connections: () => connections, switch() { context = { ...context, intent: context.intent + 1 } }, cleanup: () => rm(directory, { recursive: true }) }
}

test('preview required; successful token is idempotent and cannot be used by another renderer', async () => {
  const h = await harness()
  try {
    const file = await h.call('open')
    assert.equal((await h.call('execute', { id: file.id, token: 'fake' })).ok, false)
    assert.equal((await h.call('columns', { id: file.id, target: { ...h.table, name: 'other' } })).ok, false)
    const preview = await h.call('preview', { id: file.id, target: h.table, mappings: [{ column: 'id', source: 'csv', index: 0 }] })
    assert.equal(preview.ok, true)
    assert.equal(h.inserts(), 0)
    assert.equal((await h.call('execute', { id: file.id, token: preview.token }, { sender: { id: 2 } })).ok, false)
    const result = await h.call('execute', { id: file.id, token: preview.token })
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(await h.call('execute', { id: file.id, token: preview.token }), result)
    assert.equal(h.inserts(), 1)
  } finally { await h.cleanup() }
})

test('switching away and back invalidates pending import even with same scope key', async () => {
  const h = await harness()
  try {
    const file = await h.call('open')
    const preview = await h.call('preview', { id: file.id, target: h.table, mappings: [{ column: 'id', source: 'csv', index: 0 }] })
    h.switch()
    const result = await h.call('execute', { id: file.id, token: preview.token })
    assert.equal(result.ok, false)
    assert.match(result.error, /connection changed/i)
    assert.equal(h.inserts(), 0)
  } finally { await h.cleanup() }
})
