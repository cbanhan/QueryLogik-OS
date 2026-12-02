import assert from 'node:assert/strict'
import test from 'node:test'

import {
  migrateModelChoicesToOpus5,
  migrateModelChoicesToSonnet5,
  removeLegacyProductLicenseState
} from '../src/main/storeMigrations.mjs'

test('Sonnet 4.6 model choices migrate to Sonnet 5 without changing other choices', () => {
  const data = {
    modelChoices: {
      primary: 'claude-sonnet-4-6',
      secondary: 'claude-opus-5',
      unknown: 'custom-model'
    }
  }

  assert.equal(migrateModelChoicesToSonnet5(data), true)
  assert.deepEqual(data.modelChoices, {
    primary: 'claude-sonnet-5',
    secondary: 'claude-opus-5',
    unknown: 'custom-model'
  })
  assert.equal(data.modelChoicesDefaultMigratedToSonnet5, true)
})

test('Sonnet 4.6 choices are normalized even when the older migration marker is already set', () => {
  const data = {
    modelChoices: { primary: 'claude-sonnet-4-6' },
    modelChoicesDefaultMigratedToSonnet5: true
  }

  assert.equal(migrateModelChoicesToSonnet5(data), true)
  assert.equal(data.modelChoices.primary, 'claude-sonnet-5')
})

test('Sonnet 5 model-choice migration is unchanged when already normalized', () => {
  const data = {
    modelChoices: { primary: 'claude-sonnet-5' },
    modelChoicesDefaultMigratedToSonnet5: true
  }

  assert.equal(migrateModelChoicesToSonnet5(data), false)
  assert.equal(data.modelChoices.primary, 'claude-sonnet-5')
})

test('fresh stores record the Sonnet 5 migration without creating model choices', () => {
  const data = {}

  assert.equal(migrateModelChoicesToSonnet5(data), true)
  assert.equal(data.modelChoicesDefaultMigratedToSonnet5, true)
  assert.equal(Object.hasOwn(data, 'modelChoices'), false)
})

test('legacy Opus 5 migration marker no longer rewrites an Opus 4.8 choice', () => {
  const data = {
    modelChoices: {
      primary: 'claude-opus-4-8',
      secondary: 'claude-sonnet-5',
      unknown: 'custom-model'
    }
  }

  assert.equal(migrateModelChoicesToOpus5(data), true)
  assert.deepEqual(data.modelChoices, {
    primary: 'claude-opus-4-8',
    secondary: 'claude-sonnet-5',
    unknown: 'custom-model'
  })
  assert.equal(data.modelChoicesMigratedToOpus5, true)
})

test('legacy Opus 5 model-choice marker remains idempotent', () => {
  const data = {
    modelChoices: { primary: 'claude-opus-4-8' },
    modelChoicesMigratedToOpus5: true
  }

  assert.equal(migrateModelChoicesToOpus5(data), false)
  assert.equal(data.modelChoices.primary, 'claude-opus-4-8')
})

test('neutralized migration does not reverse choices already migrated to Opus 5', () => {
  const data = { modelChoices: { primary: 'claude-opus-5' } }

  assert.equal(migrateModelChoicesToOpus5(data), true)
  assert.equal(data.modelChoices.primary, 'claude-opus-5')
})

test('Opus 5 model-choice migration tolerates malformed stored choices', () => {
  const data = { modelChoices: [] }

  assert.equal(migrateModelChoicesToOpus5(data), true)
  assert.deepEqual(data.modelChoices, [])
  assert.equal(data.modelChoicesMigratedToOpus5, true)
})

test('legacy product-license state is deleted without inspecting encrypted values', () => {
  const encryptedValue = { toString() { throw new Error('must not inspect encrypted license data') } }
  const data = {
    licenseKey: 'QLGK-legacy',
    licenseKeyEncrypted: encryptedValue,
    licenseActivationId: 'activation-id',
    licenseLastValidatedAt: '2026-01-01T00:00:00.000Z',
    apiKeyEncrypted: 'preserved',
    savedConnections: [{ id: 'one' }]
  }

  assert.equal(removeLegacyProductLicenseState(data), true)
  assert.equal(data.productLicenseStateRemoved, true)
  assert.equal(data.apiKeyEncrypted, 'preserved')
  assert.deepEqual(data.savedConnections, [{ id: 'one' }])
  for (const field of ['licenseKey', 'licenseKeyEncrypted', 'licenseActivationId', 'licenseLastValidatedAt']) {
    assert.equal(Object.hasOwn(data, field), false)
  }
})

test('legacy product-license cleanup runs only once', () => {
  const data = { productLicenseStateRemoved: true }

  assert.equal(removeLegacyProductLicenseState(data), false)
})

test('legacy product-license fields are normalized away even if reintroduced after migration', () => {
  const data = { productLicenseStateRemoved: true, licenseKey: 'QLGK-reintroduced' }

  assert.equal(removeLegacyProductLicenseState(data), true)
  assert.equal(Object.hasOwn(data, 'licenseKey'), false)
})
