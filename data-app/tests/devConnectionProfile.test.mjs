import test from 'node:test'
import assert from 'node:assert/strict'
import { getDevConnectionProfile } from '../src/main/devConnectionProfile.mjs'
import { createConnectionProfile, parseConnectionProfile } from '../src/main/connectionProfiles.mjs'

test('demo profile is available only in unpackaged development', () => {
  for (const nodeEnv of [undefined, 'production', 'test', 'development']) {
    assert.equal(getDevConnectionProfile({ isPackaged: true, nodeEnv }), null)
    if (nodeEnv !== 'development') assert.equal(getDevConnectionProfile({ isPackaged: false, nodeEnv }), null)
  }
  assert.ok(getDevConnectionProfile({ isPackaged: false, nodeEnv: 'development' }))
})

test('demo downloads carry selected extras and strip fixture identity', () => {
  const demo = getDevConnectionProfile({ isPackaged: false, nodeEnv: 'development' })
  for (const extras of [{}, { rules: demo.rules }, { commands: demo.commands }, { rules: demo.rules, commands: demo.commands }]) {
    const parsed = parseConnectionProfile(JSON.stringify(createConnectionProfile(demo.connection, extras)))
    assert.equal(parsed.type, 'postgres')
    assert.equal(parsed.password, demo.connection.password)
    assert.equal(parsed.id, undefined)
    assert.equal(parsed.devMock, undefined)
    assert.equal(parsed.profileExtras?.commands?.length, extras.commands ? 2 : undefined)
    assert.equal(parsed.profileExtras?.rules, extras.rules?.trimEnd())
  }
})
