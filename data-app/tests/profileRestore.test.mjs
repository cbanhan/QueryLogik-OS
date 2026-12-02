import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { normalizeProfileExtras } from '../src/main/connectionProfiles.mjs'

const source = readFileSync(new URL('../src/main/index.js', import.meta.url), 'utf8')
const handlerSource = source.slice(source.indexOf("ipcMain.handle('connections:save'"), source.indexOf("ipcMain.handle('connections:updateMetadata'"))
function harness(failSave = false) {
  const store = { savedConnections: [], commands: {} }, contexts = {}
  let handler, writes = 0
  const deps = {
    isDevProfileRequest: () => false,
    ipcMain: { handle(_, fn) { handler = fn } },
    loadStore: async () => store,
    saveStore: async () => { writes++; if (failSave) { failSave = false; throw new Error('Disk failed') } },
    loadConnectionContexts: async () => contexts,
    saveConnectionContexts: async () => {},
    normalizeProfileExtras, randomUUID,
    normalizeConnectionColor: () => '', sanitizeConnectionString: () => '',
    encryptPassword: password => ({ passwordEncrypted: `encrypted:${password}` }),
    decryptPassword: entry => entry.passwordEncrypted.slice(10)
  }
  new Function(...Object.keys(deps), handlerSource)(...Object.values(deps))
  return { save: value => handler(null, value), store, contexts, writes: () => writes }
}
const connection = { type: 'postgres', name: 'Imported', host: 'host', port: '5432', password: 'secret' }
const extras = { rules: 'Always use USD', commands: [{ name: 'daily', description: '', prompt: 'Summarize @sales' }] }

test('saving imported extras restores their new scope without embedding extras in credentials', async () => {
  const h = harness()
  const saved = await h.save({ ...connection, profileExtras: extras })
  const scope = `connection:${saved.id}`
  assert.equal(h.contexts[scope], extras.rules)
  assert.equal(h.store.commands[scope][0].prompt, extras.commands[0].prompt)
  assert.ok(h.store.commands[scope][0].id)
  assert.ok(h.store.commands[scope][0].createdAt)
  assert.equal(h.store.savedConnections[0].profileExtras, undefined)
  assert.equal(h.store.savedConnections[0].password, undefined)
  const second = await h.save({ ...connection, profileExtras: extras })
  assert.notEqual(second.id, saved.id)
  assert.notEqual(h.store.commands[`connection:${second.id}`][0].id, h.store.commands[scope][0].id)
})

test('invalid extras and attempts to overwrite an existing scope are rejected before writing', async () => {
  const h = harness()
  assert.equal((await h.save({ ...connection, profileExtras: { commands: [{ name: 'bad name' }] } })).ok, false)
  assert.equal((await h.save({ ...connection, id: 'existing', profileExtras: extras })).ok, false)
  assert.equal(h.writes(), 0)
  assert.deepEqual(h.contexts, {})
})

test('failed profile save rolls back connection, rules, and commands', async () => {
  const h = harness(true)
  await assert.rejects(h.save({ ...connection, profileExtras: extras }), /Disk failed/)
  assert.deepEqual(h.store.savedConnections, [])
  assert.deepEqual(h.store.commands, {})
  assert.deepEqual(h.contexts, {})
})
