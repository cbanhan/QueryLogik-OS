import test from 'node:test'
import assert from 'node:assert/strict'

import { createScopedOperationCoordinator } from '../src/main/scopedOperationCoordinator.mjs'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

test('concurrent operations for one scope share a single attempt', async () => {
  const coordinator = createScopedOperationCoordinator()
  const pending = deferred()
  let calls = 0

  const first = coordinator.run('connection:one', async () => {
    calls += 1
    return pending.promise
  })
  const second = coordinator.run('connection:one', async () => {
    calls += 1
    return 'unexpected'
  })

  assert.equal(first, second)
  assert.equal(calls, 1)
  pending.resolve('connected')
  assert.equal(await second, 'connected')
})

test('completed and failed operations release their scope', async () => {
  const coordinator = createScopedOperationCoordinator()
  let calls = 0

  assert.equal(await coordinator.run('connection:one', async () => ++calls), 1)
  await assert.rejects(coordinator.run('connection:one', async () => {
    calls += 1
    throw new Error('failed')
  }), /failed/)
  assert.equal(await coordinator.run('connection:one', async () => ++calls), 3)
})

test('different scopes can run independently', async () => {
  const coordinator = createScopedOperationCoordinator()
  const firstPending = deferred()
  const secondPending = deferred()

  const first = coordinator.run('connection:one', () => firstPending.promise)
  const second = coordinator.run('connection:two', () => secondPending.promise)

  secondPending.resolve('two')
  assert.equal(await second, 'two')
  firstPending.resolve('one')
  assert.equal(await first, 'one')
})
