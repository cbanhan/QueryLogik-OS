// Run with ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron --test tests/csvImport.sqlite.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { parseCsv } from '../src/main/csvImport/core.mjs'
import { executeImport, inspectTable } from '../src/main/csvImport/database.mjs'

async function run(db, csv, overrides = {}) {
  const table = { schema: 'main', name: 'players' }
  const columns = await inspectTable(db, 'sqlite', table)
  return executeImport({ client: db, type: 'sqlite', table, columns, csv: parseCsv(csv), mappings: columns.map(c => c.generated ? { column: c.name, source: 'default' } : c.name === 'created_at' ? { column: c.name, source: 'now' } : c.name === 'enabled' ? { column: c.name, source: 'fixed', value: 'false' } : { column: c.name, source: 'csv', index: 0 }), checkCanceled() {}, ...overrides })
}

test('real SQLite inserts exact bigints, defaults, booleans, timestamp and generated columns', async () => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE players (id INTEGER PRIMARY KEY, player_id BIGINT NOT NULL UNIQUE, created_at TIMESTAMP NOT NULL, enabled BOOLEAN NOT NULL, doubled BIGINT GENERATED ALWAYS AS (player_id * 2) STORED)')
    const result = await run(db, 'player_id\n9007199254740993\n9007199254740994')
    assert.equal(result.ok, true, result.error)
    const rows = db.prepare('SELECT * FROM players').safeIntegers().all()
    assert.equal(rows[0].player_id, 9007199254740993n)
    assert.equal(rows[0].enabled, 0n)
    assert.equal(rows[0].created_at, rows[1].created_at)
    assert.equal(rows[0].doubled, 18014398509481986n)
  } finally { db.close() }
})

test('unique failure in later batch rolls back earlier batches', async () => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE players (player_id INTEGER NOT NULL UNIQUE)')
    const csv = 'player_id\n' + Array.from({ length: 150 }, (_, i) => String(i)).join('\n') + '\n0'
    const result = await run(db, csv)
    assert.equal(result.ok, false)
    assert.match(result.error, /SQLITE_CONSTRAINT_UNIQUE/)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players').get().n, 0)
  } finally { db.close() }
})

test('foreign keys and CHECK constraints remain enforced and cancellation rolls back', async () => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE parent(id INTEGER PRIMARY KEY); INSERT INTO parent VALUES(1); CREATE TABLE players(player_id INTEGER NOT NULL REFERENCES parent(id) CHECK(player_id > 0))')
    for (const value of ['2', '-1']) {
      const result = await run(db, `player_id\n${value}`)
      assert.equal(result.ok, false)
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players').get().n, 0)
    }
    let canceled = false
    const result = await run(db, 'player_id\n1', { onProgress() { canceled = true }, checkCanceled() { if (canceled) throw new Error('Canceled') } })
    assert.equal(result.ok, false)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players').get().n, 0)
  } finally { db.close() }
})
