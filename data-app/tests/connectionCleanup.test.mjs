import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/main/index.js', import.meta.url), 'utf8')
function body(name, next) {
  return source.slice(source.indexOf(`async function ${name}`), source.indexOf(next, source.indexOf(`async function ${name}`)))
}

test('old disconnect completion cannot reset a newer connection', async () => {
  let finish, state = 'old', aborted = false
  const closing = new Promise(resolve => { finish = resolve })
  const disconnect = new Function('teardownDbClients', 'resetActiveConnectionState', 'activeAbortController', `let activeConnectionIntent = 0; ${body('disconnectActiveClients', 'function createWindow')} return disconnectActiveClients`)(
    () => closing, () => { state = null }, { abort() { aborted = true } }
  )
  const pending = disconnect()
  assert.equal(state, null)
  assert.equal(aborted, true)
  state = 'new'
  finish()
  await pending
  assert.equal(state, 'new')
})

test('delayed loss cleanup does not broadcast an outage for a newer connection', async () => {
  let finish
  const closing = new Promise(resolve => { finish = resolve })
  const harness = new Function('closing', `
    let handlingConnectionLost = false, activeClient = {}, activeConnKey = 'old', activeConnectionGeneration = 1, broadcasts = 0;
    const isActiveDbClient = () => true;
    const teardownDbClients = () => { activeConnectionGeneration++; return closing };
    const broadcastConnectionLost = () => broadcasts++;
    ${body('handleDbClientLost', 'async function handleConnectionLostIfNeeded')}
    return { lose: () => handleDbClientLost(activeClient, 1), connect: () => { activeConnectionGeneration++; activeConnKey = 'new' }, count: () => broadcasts };
  `)(closing)
  const pending = harness.lose()
  harness.connect()
  finish()
  await pending
  assert.equal(harness.count(), 0)
})
