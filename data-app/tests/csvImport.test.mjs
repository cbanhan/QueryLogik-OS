import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, prepareImport, buildInsert, convertValue } from '../src/main/csvImport/core.mjs'
import { executeImport } from '../src/main/csvImport/database.mjs'

const column = (name, dataType = 'text', rest = {}) => ({ name, dataType, nullable: false, generated: false, hasDefault: false, default: null, maxLength: null, ...rest })

test('CSV handles BOM, CRLF, quoted delimiters, escaped quotes, and multiline records', () => {
  assert.deepEqual(parseCsv('\uFEFFid,note\r\n1,"a,b"\r\n2,"say ""hi""\nnext"\r\n'), { headers: ['id', 'note'], rows: [['1', 'a,b'], ['2', 'say "hi"\nnext']] })
  for (const text of ['a,A\n1,2', 'a,\n1,2', 'a,b\n1', 'a\n"unclosed', 'a\n"x"junk', 'a\nb"c', 'a\n\0']) assert.throws(() => parseCsv(text))
  assert.throws(() => parseCsv('a\n' + 'x\n'.repeat(10001)), /10,000/)
})

test('mapping creates exact IDs, one upload timestamp, fixed booleans, and omitted defaults', () => {
  const csv = parseCsv('player_id\n9007199254740993\n9007199254740994')
  const columns = [column('player_id', 'bigint'), column('created_at', 'timestamp'), column('enabled', 'boolean'), column('id', 'integer', { generated: true, hasDefault: true })]
  const mappings = [{ column: 'player_id', source: 'csv', index: 0 }, { column: 'created_at', source: 'now' }, { column: 'enabled', source: 'fixed', value: 'false' }, { column: 'id', source: 'default' }]
  const plan = prepareImport(csv, columns, mappings, 'postgres', '2026-10-22T12:00:00.000Z')
  assert.deepEqual(plan.columns, ['player_id', 'created_at', 'enabled'])
  assert.deepEqual(plan.rows, [['9007199254740993', plan.uploadTime, false], ['9007199254740994', plan.uploadTime, false]])
})

test('required values, NULL, malformed values, and illegal mappings reject before writing', () => {
  const csv = parseCsv('a,b\n,1')
  const columns = [column('a', 'integer')]
  for (const mapping of [{ column: 'a', source: 'null' }, { column: 'a', source: 'default' }, { column: 'a', source: 'csv', index: 0 }, { column: 'a', source: 'csv', index: 9 }, { column: 'a', source: 'now' }]) assert.throws(() => prepareImport(csv, columns, [mapping], 'postgres'))
  const optional = [column('a', 'text', { nullable: true })]
  assert.equal(prepareImport(csv, optional, [{ column: 'a', source: 'csv', index: 0 }], 'postgres').rows[0][0], '')
  assert.equal(prepareImport(csv, optional, [{ column: 'a', source: 'csv', index: 0, emptyAsNull: true }], 'postgres').rows[0][0], null)
  assert.throws(() => convertValue('2026-02-30', column('date', 'date'), 'postgres'), /invalid date/)
  assert.throws(() => convertValue('maybe', column('flag', 'boolean'), 'postgres'))
  assert.throws(() => convertValue('NaN', column('num', 'decimal'), 'postgres'))
  assert.throws(() => convertValue('not json', column('data', 'json'), 'postgres'))
})

test('SQL identifiers are escaped and CSV values stay parameters for all dialects', () => {
  for (const type of ['postgres', 'redshift', 'mysql', 'sqlite']) {
    const statement = buildInsert({ schema: 's"`', name: 't"`' }, ['value"`'], [["'); DROP TABLE players; --"]], type)
    assert.equal(statement.sql.includes('DROP'), false)
    assert.deepEqual(statement.values, ["'); DROP TABLE players; --"])
    assert.ok(statement.sql.includes(type === 'postgres' || type === 'redshift' ? '$1' : '?'))
  }
})

function pgClient({ failInsert = false, failCommit = false } = {}) {
  const calls = []
  return { calls, async query(sql, values) {
    calls.push(sql)
    if (sql.includes('information_schema.tables')) return { rows: [{ table_type: 'BASE TABLE' }] }
    if (sql.includes('information_schema.columns')) return { rows: [{ column_name: 'id', data_type: 'integer', is_nullable: 'NO', column_default: null, character_maximum_length: null, is_identity: 'NO', is_generated: 'NEVER' }] }
    if (sql.startsWith('INSERT')) {
      if (failInsert) { const error = new Error('secret CSV values'); error.code = '23505'; error.constraint = 'players_pkey'; throw error }
      return { rowCount: values.length }
    }
    if (sql === 'COMMIT' && failCommit) throw new Error('Connection lost')
    return { rows: [] }
  } }
}
const options = client => ({ client, type: 'postgres', table: { schema: 'public', name: 'players' }, csv: parseCsv('id\n1\n2'), columns: [column('id', 'integer')], mappings: [{ column: 'id', source: 'csv', index: 0 }], checkCanceled() {} })

test('transaction commits only after all rows and rolls back constraint failures', async () => {
  const client = pgClient()
  assert.equal((await executeImport(options(client))).rowCount, 2)
  assert.equal(client.calls.at(-1), 'COMMIT')
  const failing = pgClient({ failInsert: true })
  const result = await executeImport(options(failing))
  assert.equal(result.ok, false)
  assert.match(result.error, /23505.*players_pkey/)
  assert.equal(result.error.includes('secret CSV values'), false)
  assert.equal(failing.calls.at(-1), 'ROLLBACK')
})

test('cancel after a batch rolls back, and ambiguous commit is never reported as success', async () => {
  let canceled = false
  const client = pgClient()
  const result = await executeImport({ ...options(client), onProgress() { canceled = true }, checkCanceled() { if (canceled) throw new Error('Import canceled.') } })
  assert.equal(result.ok, false)
  assert.equal(client.calls.at(-1), 'ROLLBACK')
  const uncertain = await executeImport(options(pgClient({ failCommit: true })))
  assert.equal(uncertain.uncertain, true)
  assert.match(uncertain.error, /Check the table/)
})

test('MySQL requires InnoDB and rolls back warnings instead of silently altering values', async () => {
  const calls = []
  let engine = 'MyISAM'
  const client = { async query(sql, values) {
    calls.push(sql)
    if (sql.includes('information_schema.tables')) return [[{ table_type: 'BASE TABLE', engine }]]
    if (sql.includes('information_schema.triggers')) return [[]]
    if (sql.includes('information_schema.columns')) return [[{ column_name: 'id', data_type: 'integer', column_type: 'integer', is_nullable: 'NO', column_default: null, character_maximum_length: null, extra: '' }]]
    if (sql.startsWith('INSERT')) return [{ affectedRows: values.length, warningStatus: 1 }]
    return [[]]
  } }
  let result = await executeImport({ ...options(client), type: 'mysql' })
  assert.equal(result.ok, false)
  assert.match(result.error, /InnoDB/)
  assert.equal(calls.some(sql => sql.startsWith('INSERT')), false)
  engine = 'InnoDB'
  result = await executeImport({ ...options(client), type: 'mysql' })
  assert.equal(result.ok, false)
  assert.match(result.error, /warning/)
  assert.equal(calls.at(-1), 'ROLLBACK')
})

test('schema changes invalidate the preview before any writes', async () => {
  const client = pgClient()
  const result = await executeImport({ ...options(client), columns: [column('id', 'text')] })
  assert.equal(result.ok, false)
  assert.match(result.error, /definition changed/)
  assert.equal(client.calls.some(sql => sql.startsWith('INSERT')), false)
})

test('preview includes every destination column, limits examples to first five, and preserves total rows', async () => {
  const { buildRowPreview } = await import('../src/main/csvImport/core.mjs')
  const columns = [column('id', 'integer', { generated: true }), column('amount', 'integer'), column('created_at', 'text', { hasDefault: true, default: "datetime('now')" }), column('note', 'text', { nullable: true })]
  const plan = { columns: ['amount'], rows: Array.from({ length: 8 }, (_, index) => [BigInt(index + 1)]) }
  const preview = buildRowPreview(plan, columns)
  assert.deepEqual(preview.columns, ['id', 'amount', 'created_at', 'note'])
  assert.equal(preview.rows.length, 5)
  assert.deepEqual(preview.rows[0], [{ previewLabel: 'Generated by database' }, '1', { previewLabel: "Database default: datetime('now')" }, null])
  assert.equal(preview.rows[4][1], '5')
  assert.equal(plan.rows.length, 8)
})
