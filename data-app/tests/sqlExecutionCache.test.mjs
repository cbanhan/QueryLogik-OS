import test from 'node:test'
import assert from 'node:assert/strict'

import {
  clearSqlExecutionCache,
  deleteSessionSqlExecutionStates,
  deleteSqlExecutionState,
  deleteSqlTabExecutionStates,
  getSqlExecutionState,
  hasRunningSqlExecution,
  hasRunningSqlExecutionForSession,
  hasRunningSqlExecutionForTab,
  sqlExecutionKey,
  updateSqlExecutionState
} from '../src/renderer/src/utils/sqlExecutionCache.mjs'

test.beforeEach(() => clearSqlExecutionCache())

test('manual SQL execution state is isolated by scope, chat session, and SQL tab', () => {
  const first = sqlExecutionKey('connection:one', 'session-one', 'default')
  const secondTab = sqlExecutionKey('connection:one', 'session-one', 'saved-one')
  const secondSession = sqlExecutionKey('connection:one', 'session-two', 'default')

  updateSqlExecutionState(first, {
    results: { columns: ['count'], rows: [[42]], rowCount: 1 },
    databaseId: 'database-one',
    databaseName: 'Warehouse'
  })

  assert.equal(getSqlExecutionState(first).results.rows[0][0], 42)
  assert.equal(getSqlExecutionState(first).databaseName, 'Warehouse')
  assert.equal(getSqlExecutionState(secondTab).results, null)
  assert.equal(getSqlExecutionState(secondSession).results, null)
})

test('running state survives view changes and blocks a second manual query', () => {
  const running = sqlExecutionKey('group:one', 'session-one', 'default')
  const other = sqlExecutionKey('group:one', 'session-two', 'default')

  updateSqlExecutionState(running, { isRunning: true, runId: 'run-one' })

  assert.equal(getSqlExecutionState(running).isRunning, true)
  assert.equal(hasRunningSqlExecution(other), true)
  assert.equal(hasRunningSqlExecution(running), false)
  assert.equal(hasRunningSqlExecutionForSession('group:one', 'session-one'), true)
})

test('closing a SQL tab or deleting its chat discards state and rejects stale completions', () => {
  const closedTab = sqlExecutionKey('connection:one', 'session-one', 'saved-one')
  const deletedSessionTab = sqlExecutionKey('connection:one', 'session-two', 'default')

  updateSqlExecutionState(closedTab, { isRunning: true, runId: 'closed-run' })
  deleteSqlExecutionState(closedTab)
  updateSqlExecutionState(closedTab, { isRunning: false, results: { rowCount: 1 } })
  assert.equal(getSqlExecutionState(closedTab).results, null)

  updateSqlExecutionState(deletedSessionTab, { error: 'query failed' })
  deleteSessionSqlExecutionStates('connection:one', 'session-two')
  updateSqlExecutionState(deletedSessionTab, { results: { rowCount: 2 } })
  assert.equal(getSqlExecutionState(deletedSessionTab).error, null)
  assert.equal(getSqlExecutionState(deletedSessionTab).results, null)
})

test('closing a shared SQL sub-tab clears its execution state from every chat', () => {
  const firstSession = sqlExecutionKey('connection:one', 'session-one', 'saved-shared')
  const secondSession = sqlExecutionKey('connection:one', 'session-two', 'saved-shared')
  const unrelatedTab = sqlExecutionKey('connection:one', 'session-two', 'default')

  updateSqlExecutionState(firstSession, { results: { rowCount: 1 } })
  updateSqlExecutionState(secondSession, { isRunning: true, runId: 'hidden-run' })
  updateSqlExecutionState(unrelatedTab, { results: { rowCount: 2 } })

  assert.equal(hasRunningSqlExecutionForTab('connection:one', 'saved-shared'), true)
  deleteSqlTabExecutionStates('connection:one', 'saved-shared')

  assert.equal(getSqlExecutionState(firstSession).results, null)
  assert.equal(getSqlExecutionState(secondSession).isRunning, false)
  assert.equal(getSqlExecutionState(unrelatedTab).results.rowCount, 2)
  assert.equal(hasRunningSqlExecution(), false)
})

test('group database selection stays isolated from result origin and other chats', () => {
  const firstSession = sqlExecutionKey('group:one', 'session-one', 'default')
  const secondSession = sqlExecutionKey('group:one', 'session-two', 'default')

  updateSqlExecutionState(firstSession, {
    selectedDatabaseId: 'warehouse-a',
    databaseId: 'warehouse-a',
    databaseName: 'Warehouse A'
  })
  updateSqlExecutionState(firstSession, { selectedDatabaseId: 'warehouse-b' })

  assert.equal(getSqlExecutionState(firstSession).selectedDatabaseId, 'warehouse-b')
  assert.equal(getSqlExecutionState(firstSession).databaseId, 'warehouse-a')
  assert.equal(getSqlExecutionState(firstSession).databaseName, 'Warehouse A')
  assert.equal(getSqlExecutionState(secondSession).selectedDatabaseId, null)
})
