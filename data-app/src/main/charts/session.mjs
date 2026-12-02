import { normalizeAdvancedChart, patchAdvancedChart } from '../../shared/advancedCharts.mjs'

export function chartCatalog(messages) {
  return messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
    .filter(block => block.type === 'advanced_chart')
    .map(block => ({ id: block.id, revision: block.revision || 1, title: block.config.title,
      type: block.config.type, xLabel: block.config.xLabel, yLabel: block.config.yLabel, format: block.config.format, currency: block.config.currency, series: block.config.series.map(({ id, name }) => ({ id, name })) }))
}

export function findChart(messages, pending, id) {
  const block = [...messages.flatMap(message => Array.isArray(message.content) ? message.content : []), ...pending]
    .find(block => block.type === 'advanced_chart' && block.id === id)
  if (!block) throw new Error('Chart not found in this chat. Use a chart ID from the current chat catalog.')
  return block
}

export function resolveChartInput(input, messages, pending) {
  const { source, ...config } = input || {}
  if (!source) return normalizeAdvancedChart(config)
  if (config.series) throw new Error('Provide either source mappings or inline series, not both.')
  const blocks = [...messages.flatMap(message => Array.isArray(message.content) ? message.content : []), ...pending]
  const block = blocks.find(block => block.type === 'tool_call' && (block.resultId === source.resultId || block.id === source.resultId) && block.result)
  if (!block) throw new Error('Query result not found in this chat. Run a query or use an existing query result ID.')
  const { columns, rows, rowCount } = block.result
  if (rowCount > rows.length) throw new Error('This result is incomplete. Query complete aggregates before charting.')
  if (rows.length > 10000) throw new Error('Chart source exceeds 10,000 rows. Query aggregates or histogram bins instead.')
  const index = name => {
    const at = columns.indexOf(name)
    if (at < 0 || columns.lastIndexOf(name) !== at) throw new Error(`Chart source column is missing or ambiguous: ${name}`)
    return at
  }
  const numeric = value => {
    if (value === null) return null
    if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Chart source must contain numeric values.')
    if (typeof value === 'string' && !value.trim()) throw new Error('Empty values cannot be used as chart numbers.')
    const n = Number(value)
    if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n))) throw new Error('Chart source contains an invalid or unsafe number.')
    return n
  }
  if (!Array.isArray(source.series) || !source.series.length || source.series.length > 8) throw new Error('Provide 1–8 chart source series mappings.')
  const labels = source.labelColumn ? rows.map(row => String(row[index(source.labelColumn)] ?? '')) : undefined
  const series = source.series.map(mapping => {
    const scatter = mapping.type === 'scatter' || config.type === 'scatter'
    const col = scatter ? null : index(mapping.column)
    const x = scatter ? index(mapping.xColumn) : null
    const y = scatter ? index(mapping.yColumn) : null
    const style = Object.fromEntries(['color', 'lineWidth', 'lineStyle', 'markerSize', 'fillOpacity'].filter(key => mapping[key] !== undefined).map(key => [key, mapping[key]]))
    return { ...style, id: mapping.id, name: mapping.name || mapping.column || mapping.yColumn,
      type: mapping.type || (scatter ? 'scatter' : config.type === 'line' ? 'line' : 'bar'),
      data: rows.map(row => scatter ? [numeric(row[x]), numeric(row[y])] : numeric(row[col])) }
  })
  return normalizeAdvancedChart({ ...config, ...(labels ? { labels } : {}), series })
}

export function reviseChart(block, expectedRevision, patch) {
  if (expectedRevision !== (block.revision || 1)) throw new Error('Chart changed since it was read. Get the chart again before updating.')
  const config = patchAdvancedChart(block.config, patch)
  return { ...block, config, revision: (block.revision || 1) + 1 }
}
