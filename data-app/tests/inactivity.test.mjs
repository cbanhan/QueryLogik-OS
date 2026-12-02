import test from 'node:test'
import assert from 'node:assert/strict'
import { createInactivityTracker, CONNECTION_IDLE_MS } from '../src/renderer/src/utils/inactivity.mjs'

test('activity extends idle deadline and expiry fires once', () => {
  let now = 0, calls = 0
  const tracker = createInactivityTracker(() => calls++, () => now)
  now = CONNECTION_IDLE_MS - 1
  tracker.activity()
  now += CONNECTION_IDLE_MS - 1
  assert.equal(tracker.check(), false)
  now++
  assert.equal(tracker.check(), true)
  tracker.activity()
  tracker.check()
  assert.equal(calls, 1)
})

test('first input after overnight sleep expires rather than renewing session', () => {
  let now = 0, calls = 0
  const tracker = createInactivityTracker(() => calls++, () => now)
  now = 12 * CONNECTION_IDLE_MS
  tracker.activity()
  assert.equal(calls, 1)
})


test('custom timeout includes sleep and expires exactly at its deadline', () => {
  let now = 0, calls = 0
  const tracker = createInactivityTracker(() => calls++, () => now, 5 * 60 * 1000)
  now = 5 * 60 * 1000 - 1
  assert.equal(tracker.check(), false)
  now++
  tracker.activity()
  assert.equal(calls, 1)
})

test('disabled timeout never expires, including after sleep', () => {
  let now = 0, calls = 0
  const tracker = createInactivityTracker(() => calls++, () => now, null)
  now = 30 * 24 * CONNECTION_IDLE_MS
  tracker.activity()
  assert.equal(tracker.check(), false)
  assert.equal(calls, 0)
})
