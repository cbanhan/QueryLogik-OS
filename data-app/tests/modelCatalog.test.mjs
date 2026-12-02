import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_ID,
  MODEL_CATALOG,
  getModelContextWindow,
  normalizeModel
} from '../src/shared/modelCatalog.mjs'

test('model catalog exposes the supported selector lineup in display order', () => {
  assert.deepEqual(MODEL_CATALOG, [
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', contextWindow: 1000000 },
    { id: 'claude-opus-5-5', label: 'Opus 5.5', contextWindow: 1000000 },
    { id: 'claude-sonnet-5', label: 'Sonnet 5', contextWindow: 300000 },
    { id: 'claude-opus-5', label: 'Opus 5', contextWindow: 1000000 },
    { id: 'claude-opus-4-8', label: 'Opus 4.8', contextWindow: 1000000 },
    { id: 'claude-opus-4-6', label: 'Opus 4.6', contextWindow: 1000000 }
  ])
})

test('all supported model ids survive normalization and unknown ids use Sonnet 5.5', () => {
  for (const model of MODEL_CATALOG) {
    assert.equal(normalizeModel(model.id), model.id)
  }
  assert.equal(DEFAULT_MODEL_ID, 'claude-sonnet-5-5')
  assert.equal(normalizeModel('unknown-model'), DEFAULT_MODEL_ID)
})

test('context windows come from the catalog with the default as fallback', () => {
  assert.equal(DEFAULT_MODEL_CONTEXT_WINDOW, 1000000)
  assert.equal(getModelContextWindow('claude-sonnet-5-5'), 1000000)
  assert.equal(getModelContextWindow('claude-opus-5-5'), 1000000)
  assert.equal(getModelContextWindow('claude-opus-5'), 1000000)
  assert.equal(getModelContextWindow('claude-opus-4-8'), 1000000)
  assert.equal(getModelContextWindow('claude-opus-4-6'), 1000000)
  assert.equal(getModelContextWindow('unknown-model'), DEFAULT_MODEL_CONTEXT_WINDOW)
})
