// References display the canonical chart again without duplicating its data or identity.
export function appendChartReference(blocks, chartId, referenceId) {
  if (blocks.some(block => block.type === 'advanced_chart' && block.id === chartId)) return null
  const existing = blocks.find(block => block.type === 'chart_reference' && block.chartId === chartId)
  if (existing) return existing
  const reference = { id: referenceId, type: 'chart_reference', chartId }
  blocks.push(reference)
  return reference
}

export function buildChartLookup(messages, pending = []) {
  const lookup = new Map()
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block.type === 'advanced_chart') lookup.set(block.id, { block, messageId: message.id })
    }
  }
  for (const block of pending) {
    if (block.type === 'advanced_chart') lookup.set(block.id, { block })
  }
  return lookup
}
