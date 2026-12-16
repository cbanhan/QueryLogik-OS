export const MODEL_CATALOG = Object.freeze([
  Object.freeze({ id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-opus-5-5', label: 'Opus 5.5', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-haiku-5-5', label: 'Haiku 5.5', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-sonnet-5', label: 'Sonnet 5', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-opus-5', label: 'Opus 5', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-opus-4-8', label: 'Opus 4.8', contextWindow: 1000000 }),
  Object.freeze({ id: 'claude-opus-4-6', label: 'Opus 4.6', contextWindow: 1000000 })
])

export const DEFAULT_MODEL_ID = 'claude-sonnet-5-5'
export const DEFAULT_MODEL_CONTEXT_WINDOW = MODEL_CATALOG.find(model => model.id === DEFAULT_MODEL_ID).contextWindow

const MODEL_BY_ID = new Map(MODEL_CATALOG.map(model => [model.id, model]))

export function normalizeModel(modelId) {
  return MODEL_BY_ID.has(modelId) ? modelId : DEFAULT_MODEL_ID
}

export function getModelContextWindow(modelId) {
  return MODEL_BY_ID.get(modelId)?.contextWindow || DEFAULT_MODEL_CONTEXT_WINDOW
}
