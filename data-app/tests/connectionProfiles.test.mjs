import test from 'node:test'
import assert from 'node:assert/strict'
import { createConnectionProfile, parseConnectionProfile, PROFILE_MAX_BYTES } from '../src/main/connectionProfiles.mjs'

const base = { name: 'Production', type: 'postgres', host: 'db.example.com', port: '5432', database: 'analytics', user: 'reader', password: 'p@ss:/?#雪', ssl: true, sslVerify: true }
const roundTrip = connection => parseConnectionProfile(JSON.stringify(createConnectionProfile(connection)))

test('all supported database types round trip credentials and SSL settings', () => {
  for (const type of ['postgres', 'redshift', 'mysql', 'redis']) {
    const actual = roundTrip({ ...base, type })
    for (const [key, value] of Object.entries({ ...base, type })) assert.equal(actual[key], value)
  }
  assert.equal(roundTrip({ ...base, password: '' }).password, '')
})

test('URL options survive export while credentials use dedicated fields', () => {
  const actual = roundTrip({ ...base, connectionStringMode: true, connectionString: 'postgresql://reader:secret@db.example.com:5432/analytics?sslmode=verify-full&application_name=QueryLogik' })
  const url = new URL(actual.connectionString)
  assert.equal(url.username, '')
  assert.equal(url.password, '')
  assert.equal(url.searchParams.get('application_name'), 'QueryLogik')
  assert.equal(url.searchParams.get('sslmode'), 'verify-full')
  assert.equal(actual.password, base.password)
  assert.equal(actual.connectionStringMode, true)
  assert.equal(roundTrip({ ...base, type: 'redis', connectionStringMode: true, connectionString: 'rediss://db.example.com:6379/0' }).ssl, true)
})

test('portable records exclude local identity, unrelated data, and encrypted credentials', () => {
  const profile = roundTrip({ ...base, id: 'existing-id', passwordEncrypted: 'encrypted', apiKey: 'private', commands: ['private'], pinnedAt: 42, connections: ['existing-id'] })
  assert.deepEqual(Object.keys(profile).sort(), ['type', 'name', 'host', 'port', 'database', 'user', 'password', 'ssl', 'sslVerify', 'connectionString', 'connectionStringMode'].sort())
})

test('reject malformed, oversized, unsupported and invalid profiles without exposing input', () => {
  assert.throws(() => parseConnectionProfile('{secret-password'), /not valid JSON/)
  assert.throws(() => parseConnectionProfile(' '.repeat(PROFILE_MAX_BYTES + 1)), /too large/)
  assert.throws(() => parseConnectionProfile(JSON.stringify({ ...createConnectionProfile(base), version: 2 })), /version/)
  for (const patch of [{ type: 'sqlite' }, { type: 'group' }, { type: '__proto__' }, { port: 0 }, { port: '65536' }, { ssl: 'true' }, { password: {} }, { host: '' }, { connectionStringMode: true }, { connectionString: 'mysql://host/db' }]) {
    assert.throws(() => roundTrip({ ...base, ...patch }))
  }
})

test('optional rules and commands round trip independently without local command IDs', () => {
  const command = { name: 'daily', description: 'Daily report', prompt: 'Read @orders\nSummarize sales' }
  for (const extras of [{ rules: 'Use USD' }, { commands: [command] }, { rules: 'Use USD', commands: [command] }, { rules: '', commands: [] }]) {
    const actual = parseConnectionProfile(JSON.stringify(createConnectionProfile(base, extras)))
    assert.deepEqual(actual.profileExtras, extras)
  }
  assert.equal(roundTrip(base).profileExtras, undefined)
  const actual = parseConnectionProfile(JSON.stringify(createConnectionProfile(base, { rules: 'Static rules\n\n## Changelog\nOld finding' })))
  assert.equal(actual.profileExtras.rules, 'Static rules')
})

test('reject malformed optional contents and duplicate commands before import', () => {
  const command = { name: 'daily', prompt: 'Hello' }
  for (const extras of [{ rules: {} }, { commands: {} }, { commands: [command, { ...command, name: 'DAILY' }] }, { commands: [{ ...command, id: 'foreign' }] }, { commands: [{ ...command, prompt: 'x'.repeat(20001) }] }, { commands: Array(251).fill(command) }]) {
    assert.throws(() => parseConnectionProfile(JSON.stringify({ ...createConnectionProfile(base), ...extras })))
  }
  assert.throws(() => createConnectionProfile({ ...base, type: 'redis' }, { commands: [command] }))
})
