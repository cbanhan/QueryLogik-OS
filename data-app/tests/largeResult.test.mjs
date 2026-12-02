import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LARGE_RESULT_MODEL_ROW_CAP,
  LARGE_RESULT_PROFILE_ROW_CAP,
  buildColumnProfile,
  buildQueryResultModelContext,
  selectRepresentativeRows
} from '../src/main/largeResult.mjs'

function numberedRows(count) {
  return Array.from({ length: count }, (_, index) => [index])
}

test('representative sampling is deterministic and spans both edges', () => {
  const rows = numberedRows(1000)
  const first = selectRepresentativeRows(rows, LARGE_RESULT_MODEL_ROW_CAP)
  const second = selectRepresentativeRows(rows, LARGE_RESULT_MODEL_ROW_CAP)

  assert.deepEqual(first, second)
  assert.equal(first.length, LARGE_RESULT_MODEL_ROW_CAP)
  assert.deepEqual(first.slice(0, 10), rows.slice(0, 10))
  assert.deepEqual(first.slice(-10), rows.slice(-10))
  assert.ok(first.some(row => row[0] > 100 && row[0] < 900))
})

test('500 rows keep normal behavior and 501 rows enter large-result mode', () => {
  const normal = buildQueryResultModelContext(
    { sql: 'SELECT n', columns: ['n'], rows: numberedRows(500), rowCount: 500 },
    { sampleRows: 5 }
  )
  const large = buildQueryResultModelContext(
    { sql: 'SELECT n', columns: ['n'], rows: numberedRows(501), rowCount: 501 },
    { fetchAllRows: true }
  )

  assert.equal(normal.metadata, null)
  assert.match(normal.text, /Sample rows \(5 of 500/)
  assert.equal(large.metadata.modelContextMode, 'large_result')
  assert.equal(large.metadata.modelRowsIncluded, LARGE_RESULT_MODEL_ROW_CAP)
  assert.match(large.text, /maximum 100/)
  assert.doesNotMatch(large.text, /"n":250.*"n":251/s)
})

test('declared row count can trigger large-result mode when fewer rows are locally available', () => {
  const context = buildQueryResultModelContext({
    sql: 'SELECT n',
    columns: ['n'],
    rows: numberedRows(50),
    rowCount: 1000
  })

  assert.equal(context.metadata.modelContextMode, 'large_result')
  assert.match(context.text, /Count note: rowCount=1000, while 50 rows are locally available/)
})

test('profile distinguishes identifiers, numerics, timestamps, booleans, enums, blanks, and JSON', () => {
  const columns = ['user_id', 'amount', 'created_at', 'active', 'status', 'notes', 'payload']
  const rows = Array.from({ length: 200 }, (_, index) => [
    String(index + 1000),
    index * 2.5,
    new Date(Date.UTC(2026, 0, 1 + (index % 28))).toISOString(),
    index % 2 === 0,
    index % 3 === 0 ? 'open' : 'closed',
    index % 4 === 0 ? '   ' : `note ${index}`,
    JSON.stringify({ source: 'app', sequence: index })
  ])
  const profile = buildColumnProfile(columns, rows)

  assert.match(profile.text, /user_id: .*type=identifier-like \(name\)/)
  assert.match(profile.text, /amount: .*type=numeric, min=0/)
  assert.match(profile.text, /created_at: .*type=date\/time \(timestamp\)/)
  assert.match(profile.text, /active: .*type=boolean/)
  assert.match(profile.text, /status: .*enum-like distinct=2/)
  assert.match(profile.text, /notes: .*blank=50/)
  assert.match(profile.text, /payload: .*type=JSON-like.*source.*sequence/)
})

test('profile scan and generated context remain bounded', () => {
  const rows = Array.from({ length: LARGE_RESULT_PROFILE_ROW_CAP + 250 }, (_, index) => [index, 'x'.repeat(2000)])
  const profile = buildColumnProfile(['sequence', 'description'], rows)
  const context = buildQueryResultModelContext({
    sql: 'SELECT sequence, description',
    columns: ['sequence', 'description'],
    rows,
    rowCount: rows.length
  })

  assert.equal(profile.rowsScanned, LARGE_RESULT_PROFILE_ROW_CAP)
  assert.equal(profile.isSampled, true)
  assert.ok(context.text.length < 40000)
  assert.ok(context.metadata.modelRowsIncluded < LARGE_RESULT_MODEL_ROW_CAP)
  assert.match(context.text, /representative-row text budget was reached/)
})

test('enum examples are truncated and identifier values are not echoed in profiles', () => {
  const secretLikeId = 'customer-secret-value-that-should-not-appear-in-profile'
  const longEnum = `category-${'x'.repeat(200)}`
  const rows = Array.from({ length: 100 }, (_, index) => [
    `${secretLikeId}-${index}`,
    index % 2 === 0 ? longEnum : 'other'
  ])
  const profile = buildColumnProfile(['account_id', 'category'], rows)

  assert.doesNotMatch(profile.text, new RegExp(secretLikeId))
  assert.ok(!profile.text.includes(longEnum))
  assert.match(profile.text, /category-.*…/)
})

test('credential-like columns are redacted from representative rows and profiles', () => {
  const rows = Array.from({ length: 501 }, (_, index) => [index, 'do-not-send-this-token'])
  const context = buildQueryResultModelContext({
    sql: 'SELECT id, api_key',
    columns: ['id', 'api_key'],
    rows,
    rowCount: rows.length
  })

  assert.doesNotMatch(context.text, /do-not-send-this-token/)
  assert.match(context.text, /api_key: .*type=sensitive \(values redacted from model context\)/)
  assert.match(context.text, /"api_key":"\[redacted\]"/)
})

test('one extremely wide row cannot bypass the representative-row text budget', () => {
  const columns = Array.from({ length: 500 }, (_, index) => `column_${index}`)
  const row = columns.map(() => 'x'.repeat(1000))
  const context = buildQueryResultModelContext({
    sql: 'SELECT wide_row',
    columns,
    rows: Array.from({ length: 501 }, () => row),
    rowCount: 501
  })

  assert.ok(context.text.length < 45000)
  assert.match(context.text, /columns omitted by row text budget/)
})
