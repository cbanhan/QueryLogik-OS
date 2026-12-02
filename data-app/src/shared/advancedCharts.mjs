// Serializable, versioned chart data. Only this module translates it into executable
// ECharts options: callers must never merge model-supplied ECharts options.
export const ADVANCED_CHART_VERSION = 1
export const ADVANCED_CHART_LIMITS = Object.freeze({ series: 8, pointsPerSeries: 10000, totalPoints: 20000, labels: 1000, annotations: 12, bytes: 1000000 })
const TYPES = ['bar', 'line', 'combo', 'histogram', 'scatter', 'pie', 'doughnut']
const COLORS = { blue: '#3b82f6', green: '#16a34a', red: '#ef4444', orange: '#f97316', yellow: '#eab308', purple: '#8b5cf6', pink: '#ec4899', teal: '#14b8a6', cyan: '#06b6d4', indigo: '#6366f1', gray: '#64748b', grey: '#64748b', black: '#111827', white: '#ffffff', navy: '#1e3a8a', lime: '#84cc16' }
const DEFAULT_PALETTE = ['#4f83e8', '#21a68a', '#9271db', '#d99a40', '#d76e86', '#55a7bf', '#76869c', '#9ca657']
const SPEC_KEYS = ['id', 'version', 'kind', 'type', 'title', 'subtitle', 'labels', 'series', 'xLabel', 'yLabel', 'palette', 'annotations', 'trend', 'histogram', 'orientation', 'stacked', 'format', 'currency']
const SERIES_KEYS = ['id', 'name', 'type', 'data', 'color', 'lineWidth', 'lineStyle', 'markerSize', 'fillOpacity']

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${name} must be an object.`)
  return value
}
function keys(value, allowed, name) {
  object(value, name)
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`Unsupported ${name} field: ${key}.`)
}
function text(value, name, max = 160, fallback = '') {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`${name} must be text of at most ${max} characters.`)
  return value.trim()
}
function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e15) throw new Error(`${name} must be a finite number between -1e15 and 1e15.`)
  return value
}
function bounded(value, name, min, max, fallback, integer = false) {
  if (value === undefined) return fallback
  finite(value, name)
  if (value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`${name} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}.`)
  return value
}
function enumeration(value, allowed, name, fallback) {
  if (value === undefined) return fallback
  if (!allowed.includes(value)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`)
  return value
}
function flag(value, name, fallback = false) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean.`)
  return value
}
function color(value, name) {
  if (typeof value !== 'string') throw new Error(`${name} must be a color name or hex color.`)
  const normalized = value.trim().toLowerCase()
  if (COLORS[normalized]) return COLORS[normalized]
  if (/^#[a-f\d]{6}$/.test(normalized)) return normalized
  if (/^#[a-f\d]{3}$/.test(normalized)) return `#${[...normalized.slice(1)].map(c => c + c).join('')}`
  throw new Error(`${name} must be a supported color name or #RRGGBB hex color.`)
}
function coordinate(value, name) {
  return typeof value === 'string' ? text(value, name, 160) : finite(value, name)
}
function identifier(value, fallback) {
  const id = text(value, 'Series ID', 80, fallback)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(id)) throw new Error('Series IDs must use letters, numbers, dots, underscores, colons, or hyphens.')
  return id
}

export function normalizeAdvancedChart(input) {
  keys(input, SPEC_KEYS, 'chart')
  if (input.version !== undefined && input.version !== ADVANCED_CHART_VERSION) throw new Error('Unsupported advanced chart version.')
  if (input.kind !== undefined && input.kind !== 'advanced') throw new Error('Unsupported chart kind.')
  const type = enumeration(input.type, TYPES, 'Chart type')
  if (!type) throw new Error('Chart type is required.')
  if (!Array.isArray(input.series) || input.series.length < 1 || input.series.length > ADVANCED_CHART_LIMITS.series) throw new Error('Provide between 1 and 8 chart series.')
  const isRadial = type === 'pie' || type === 'doughnut'
  if ((isRadial || type === 'histogram') && input.series.length !== 1) throw new Error(`${type} charts accept exactly one series.`)
  if (input.labels !== undefined && (!Array.isArray(input.labels) || input.labels.length > ADVANCED_CHART_LIMITS.labels)) throw new Error('Labels must be an array of at most 1,000 entries.')
  const labels = (input.labels || []).map(label => text(label, 'Category label'))
  if (new Set(labels).size !== labels.length) throw new Error('Category labels must be unique; aggregate duplicate categories first.')
  let total = 0
  const series = input.series.map((entry, index) => {
    keys(entry, SERIES_KEYS, 'series')
    const seriesType = enumeration(entry.type, ['bar', 'line', 'scatter'], 'Series type', type === 'line' ? 'line' : type === 'scatter' ? 'scatter' : 'bar')
    if ((type === 'scatter') !== (seriesType === 'scatter')) throw new Error('Scatter series require a scatter chart, and scatter charts require scatter series.')
    if (type === 'bar' && seriesType !== 'bar') throw new Error('Use a combo chart to combine bars and lines.')
    if (type === 'line' && seriesType !== 'line') throw new Error('Use a combo chart to combine bars and lines.')
    if (!Array.isArray(entry.data) || entry.data.length > ADVANCED_CHART_LIMITS.pointsPerSeries) throw new Error('Series data must contain at most 10,000 points. Aggregate larger results first.')
    total += entry.data.length
    const data = entry.data.map((value, pointIndex) => {
      if (seriesType === 'scatter') {
        if (!Array.isArray(value) || value.length !== 2) throw new Error('Scatter points must contain exactly [x, y].')
        return value.map((n, axis) => finite(n, `Point ${pointIndex} ${axis ? 'y' : 'x'}`))
      }
      if (value === null) return null
      const n = finite(value, 'Series value')
      if (isRadial && n < 0) throw new Error('Pie and doughnut values cannot be negative.')
      return n
    })
    if (!['scatter', 'histogram'].includes(type) && data.length !== labels.length) throw new Error('Each series must have exactly one value per category label.')
    const normalized = { id: identifier(entry.id, `series-${index + 1}`), name: text(entry.name, 'Series name', 100, `Series ${index + 1}`), type: seriesType, data }
    if (entry.color !== undefined) normalized.color = color(entry.color, 'Series color')
    if (entry.lineWidth !== undefined) normalized.lineWidth = bounded(entry.lineWidth, 'Line width', 0.5, 8)
    if (entry.lineStyle !== undefined) normalized.lineStyle = enumeration(entry.lineStyle, ['solid', 'dashed', 'dotted'], 'Line style')
    if (entry.markerSize !== undefined) normalized.markerSize = bounded(entry.markerSize, 'Marker size', 0, 24)
    if (entry.fillOpacity !== undefined) normalized.fillOpacity = bounded(entry.fillOpacity, 'Fill opacity', 0, 1)
    return normalized
  })
  if (total > ADVANCED_CHART_LIMITS.totalPoints) throw new Error('Charts support at most 20,000 total points. Aggregate larger results first.')
  if (new Set(series.map(s => s.id)).size !== series.length) throw new Error('Series IDs must be unique.')
  const normalized = {
    version: 1, kind: 'advanced', type,
    title: text(input.title, 'Title', 160, 'Chart'),
    subtitle: text(input.subtitle, 'Subtitle', 320),
    labels, series,
    xLabel: text(input.xLabel, 'X-axis label', 100), yLabel: text(input.yLabel, 'Y-axis label', 100),
    orientation: enumeration(input.orientation, ['vertical', 'horizontal'], 'Orientation', 'vertical'),
    stacked: flag(input.stacked, 'Stacked'),
    format: enumeration(input.format, ['number', 'percent', 'currency'], 'Value format', 'number')
  }
  if (input.id !== undefined) normalized.id = identifier(input.id)
  if (normalized.orientation === 'horizontal' && !['bar', 'combo'].includes(type)) throw new Error('Horizontal orientation is supported for bar and combo charts only.')
  if (normalized.stacked && !['bar', 'combo'].includes(type)) throw new Error('Stacking is supported for bar and combo charts only.')
  if (input.currency !== undefined) {
    if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency)) throw new Error('Currency must be a three-letter uppercase currency code.')
    normalized.currency = input.currency
  }
  if (normalized.format === 'currency' && !normalized.currency) normalized.currency = 'USD'
  if (input.palette !== undefined) {
    if (!Array.isArray(input.palette) || input.palette.length < 1 || input.palette.length > 12) throw new Error('Palette must contain between 1 and 12 colors.')
    normalized.palette = input.palette.map(c => color(c, 'Palette color'))
  }
  if (input.histogram !== undefined && type !== 'histogram') throw new Error('Histogram options require a histogram chart.')
  if (type === 'histogram') {
    const histogram = input.histogram || {}
    keys(histogram, ['bins'], 'histogram')
    normalized.histogram = { bins: bounded(histogram.bins, 'Histogram bins', 1, 60, Math.min(30, Math.max(1, Math.ceil(Math.sqrt(series[0].data.filter(n => n !== null).length)))) , true) }
  }
  if (input.trend !== undefined && input.trend !== null) {
    keys(input.trend, ['seriesId', 'method', 'window', 'color', 'lineWidth', 'lineStyle', 'markerSize'], 'trend')
    if (!['bar', 'line', 'combo', 'scatter'].includes(type)) throw new Error('Trend overlays require a bar, line, combo, or scatter chart.')
    const seriesId = identifier(input.trend.seriesId, series[0].id)
    const source = series.find(s => s.id === seriesId)
    if (!source) throw new Error('Trend source series was not found.')
    const method = enumeration(input.trend.method, ['movingAverage', 'linear'], 'Trend method')
    if (!method) throw new Error('Specify a trend method: movingAverage or linear.')
    if (type === 'scatter' && method === 'movingAverage') throw new Error('Moving averages require an ordered category series; use a linear trend for scatter charts.')
    normalized.trend = { seriesId, method }
    if (method === 'movingAverage') normalized.trend.window = bounded(input.trend.window, 'Moving average window', 2, 100, 3, true)
    else if (input.trend.window !== undefined) throw new Error('Window applies only to moving averages.')
    if (input.trend.color !== undefined) normalized.trend.color = color(input.trend.color, 'Trend color')
    if (input.trend.lineWidth !== undefined) normalized.trend.lineWidth = bounded(input.trend.lineWidth, 'Trend line width', 0.5, 8)
    if (input.trend.lineStyle !== undefined) normalized.trend.lineStyle = enumeration(input.trend.lineStyle, ['solid', 'dashed', 'dotted'], 'Trend line style')
    if (input.trend.markerSize !== undefined) normalized.trend.markerSize = bounded(input.trend.markerSize, 'Trend marker size', 0, 24)
    if (!computeTrend(source, normalized.trend).some(value => value !== null)) throw new Error('Insufficient valid source data for this trend method and window.')
  }
  if (input.annotations !== undefined) {
    if (!Array.isArray(input.annotations) || input.annotations.length > ADVANCED_CHART_LIMITS.annotations) throw new Error('Provide at most 12 annotations.')
    if (isRadial && input.annotations.length) throw new Error('Annotations require a chart with axes.')
    normalized.annotations = input.annotations.map(annotation => {
      keys(annotation, ['type', 'axis', 'from', 'to', 'value', 'x', 'y', 'radiusX', 'radiusY', 'label', 'color'], 'annotation')
      const annotationType = enumeration(annotation.type, ['range', 'line', 'ellipse'], 'Annotation type')
      if (!annotationType) throw new Error('Annotation type is required.')
      const value = { type: annotationType, label: text(annotation.label, 'Annotation label', 120) }
      if (annotation.color !== undefined) value.color = color(annotation.color, 'Annotation color')
      if (annotationType === 'ellipse') {
        if (type !== 'scatter') throw new Error('Ellipse annotations require a scatter chart.')
        value.x = finite(annotation.x, 'Ellipse x')
        value.y = finite(annotation.y, 'Ellipse y')
        value.radiusX = bounded(annotation.radiusX, 'Ellipse X radius', Number.EPSILON, 1e15)
        value.radiusY = bounded(annotation.radiusY, 'Ellipse Y radius', Number.EPSILON, 1e15)
      } else {
        value.axis = enumeration(annotation.axis, ['x', 'y'], 'Annotation axis', 'x')
        const categoryAxis = !['scatter', 'histogram'].includes(type) && value.axis === (normalized.orientation === 'horizontal' ? 'y' : 'x')
        const read = (n, field) => {
          const v = coordinate(n, field)
          if (categoryAxis) {
            if (typeof v === 'string' ? !labels.includes(v) : (!Number.isInteger(v) || v < 0 || v >= labels.length)) throw new Error(`${field} must refer to an existing category label or index.`)
          } else if (typeof v !== 'number') throw new Error(`${field} must be numeric on a value axis.`)
          return v
        }
        if (annotationType === 'range') {
          value.from = read(annotation.from, 'Range start')
          value.to = read(annotation.to, 'Range end')
          const start = typeof value.from === 'string' ? labels.indexOf(value.from) : value.from
          const end = typeof value.to === 'string' ? labels.indexOf(value.to) : value.to
          if (start > end) throw new Error('Range start must not exceed range end.')
        } else value.value = read(annotation.value, 'Reference line value')
      }
      return value
    })
  }
  if (JSON.stringify(normalized).length > ADVANCED_CHART_LIMITS.bytes) throw new Error('Chart specification is too large. Aggregate the data first.')
  return normalized
}

// Updates merge by stable series ID. Omitted source data is never reconstructed.
export function patchAdvancedChart(config, patch) {
  const base = normalizeAdvancedChart(config)
  keys(patch, SPEC_KEYS.filter(key => !['id', 'kind', 'version'].includes(key)), 'chart update')
  const next = { ...base, ...patch }
  if (patch.series !== undefined) {
    if (!Array.isArray(patch.series)) throw new Error('Series updates must be an array.')
    const seen = new Set()
    next.series = base.series.map(series => ({ ...series, data: series.data.map(value => Array.isArray(value) ? [...value] : value) }))
    for (const change of patch.series) {
      keys(change, SERIES_KEYS, 'series update')
      const id = identifier(change.id)
      if (seen.has(id)) throw new Error('Do not update the same series twice.')
      seen.add(id)
      const index = next.series.findIndex(series => series.id === id)
      if (index === -1) {
        if (!Array.isArray(change.data)) throw new Error(`Series ${id} was not found. New series must include source data.`)
        next.series.push({ ...change })
      } else next.series[index] = { ...next.series[index], ...change }
    }
  }
  if (patch.trend && base.trend) next.trend = { ...base.trend, ...patch.trend }
  if (patch.histogram && base.histogram) next.histogram = { ...base.histogram, ...patch.histogram }
  return normalizeAdvancedChart(next)
}

export function histogramBins(samples, binCount) {
  const values = samples.filter(value => value !== null)
  if (!values.length) return []
  let min = Math.min(...values), max = Math.max(...values)
  if (min === max) { const padding = Math.max(Math.abs(min) * 0.05, 0.5); min -= padding; max += padding }
  const width = (max - min) / binCount
  const bins = Array.from({ length: binCount }, (_, index) => [min + width * index, min + width * (index + 1), 0])
  for (const value of values) bins[Math.min(binCount - 1, Math.max(0, Math.floor((value - min) / width)))][2]++
  return bins
}

export function computeTrend(source, trend) {
  if (trend.method === 'movingAverage') {
    const window = trend.window || 3
    return source.data.map((_, index) => {
      if (index + 1 < window) return null
      const slice = source.data.slice(index + 1 - window, index + 1)
      return slice.some(value => value === null) ? null : slice.reduce((sum, value) => sum + value, 0) / window
    })
  }
  const points = source.type === 'scatter' ? source.data : source.data.flatMap((value, index) => value === null ? [] : [[index, value]])
  if (points.length < 2) return []
  const meanX = points.reduce((sum, point) => sum + point[0], 0) / points.length
  const meanY = points.reduce((sum, point) => sum + point[1], 0) / points.length
  const variance = points.reduce((sum, point) => sum + (point[0] - meanX) ** 2, 0)
  if (variance === 0) return []
  const slope = points.reduce((sum, point) => sum + (point[0] - meanX) * (point[1] - meanY), 0) / variance
  const predict = x => meanY + slope * (x - meanX)
  if (source.type === 'scatter') {
    const xs = points.map(point => point[0]), min = Math.min(...xs), max = Math.max(...xs)
    return [[min, predict(min)], [max, predict(max)]]
  }
  return source.data.map((_, index) => predict(index))
}

function numberFormatter(config, compact = false) {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: config.format === 'percent' ? 1 : 2,
    ...(compact ? { notation: 'compact' } : {}),
    ...(config.format === 'currency' ? { style: 'currency', currency: config.currency || 'USD' } : {}),
    ...(config.format === 'percent' ? { style: 'percent' } : {})
  }).format
}
function rgba(hex, alpha) {
  return `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha})`
}

export function buildAdvancedChartOption(input, { dark = false, animation = false, width = 720 } = {}) {
  const config = normalizeAdvancedChart(input)
  const foreground = dark ? '#d9e2ef' : '#334155', muted = dark ? '#95a4b8' : '#64748b', grid = dark ? '#283344' : '#e9eef5'
  const palette = config.palette || DEFAULT_PALETTE
  const radial = ['pie', 'doughnut'].includes(config.type)
  const horizontal = config.orientation === 'horizontal'
  const formatter = numberFormatter(config), axisFormatter = numberFormatter(config, true)
  const series = config.series.map((source, index) => {
    const seriesColor = source.color || palette[index % palette.length]
    const base = { id: source.id, name: source.name, type: source.type, data: source.data, animation, itemStyle: { color: seriesColor }, emphasis: { focus: 'series' }, clip: true }
    if (radial) return { ...base, type: 'pie', radius: config.type === 'doughnut' ? ['48%', '72%'] : '72%', center: ['50%', '55%'], avoidLabelOverlap: true, minAngle: 0, itemStyle: { borderRadius: 3, borderColor: dark ? '#151d29' : '#ffffff', borderWidth: 2 }, label: { color: foreground, formatter: '{b}', overflow: 'truncate', width: 110 }, data: source.data.map((value, i) => ({ name: config.labels[i], value, itemStyle: { color: source.color || palette[i % palette.length] } })) }
    if (config.type === 'histogram') {
      return { ...base, type: 'custom', dimensions: ['From', 'To', 'Count'], encode: { x: [0, 1], y: 2, tooltip: [0, 1, 2] }, data: histogramBins(source.data, config.histogram.bins), renderItem: (_params, api) => {
        const start = api.coord([api.value(0), 0]), end = api.coord([api.value(1), api.value(2)])
        return { type: 'rect', shape: { x: start[0] + 1, y: end[1], width: Math.max(0, end[0] - start[0] - 2), height: Math.max(0, start[1] - end[1]), r: [3, 3, 0, 0] }, style: { fill: seriesColor, opacity: source.fillOpacity ?? 0.88 } }
      } }
    }
    if (source.type === 'line') return { ...base, smooth: false, connectNulls: false, symbol: 'circle', symbolSize: source.markerSize ?? 5, showSymbol: source.data.length <= 24, lineStyle: { color: seriesColor, width: source.lineWidth ?? 2.5, type: source.lineStyle || 'solid' }, ...(source.fillOpacity ? { areaStyle: { color: seriesColor, opacity: source.fillOpacity } } : {}) }
    if (source.type === 'scatter') return { ...base, symbolSize: source.markerSize ?? 8, itemStyle: { color: seriesColor, opacity: source.fillOpacity ?? 0.72 } }
    return { ...base, stack: config.stacked ? 'total' : undefined, barMaxWidth: 44, barGap: '20%', itemStyle: { color: seriesColor, opacity: source.fillOpacity ?? 0.9, borderRadius: config.stacked ? 0 : 3 } }
  })
  if (config.trend) {
    const source = config.series.find(s => s.id === config.trend.seriesId)
    const trend = config.trend, trendData = computeTrend(source, trend)
    if (trendData.length) series.push({ id: '__trend', type: 'line', name: trend.method === 'linear' ? `${source.name} · linear fit` : `${source.name} · ${trend.window}-point moving average`, data: trendData, showSymbol: Boolean(trend.markerSize), symbolSize: trend.markerSize ?? 0, smooth: false, connectNulls: false, lineStyle: { width: trend.lineWidth ?? 2.5, type: trend.lineStyle || 'dashed', color: trend.color || palette[1 % palette.length] }, itemStyle: { color: trend.color || palette[1 % palette.length] }, z: 4, animation })
  }
  const areas = [], lines = []
  for (const annotation of config.annotations || []) {
    const c = annotation.color || palette[1 % palette.length]
    if (annotation.type === 'range') areas.push([{ name: annotation.label, [`${annotation.axis}Axis`]: annotation.from, itemStyle: { color: rgba(c, dark ? 0.18 : 0.1) }, label: { color: foreground, fontSize: 11, position: 'insideTop' } }, { [`${annotation.axis}Axis`]: annotation.to }])
    if (annotation.type === 'line') lines.push({ name: annotation.label, [`${annotation.axis}Axis`]: annotation.value, lineStyle: { color: c, type: 'dashed', width: 1.5 }, label: { color: muted, formatter: annotation.label || '{c}', fontSize: 11, position: 'insideEndTop' } })
    if (annotation.type === 'ellipse') {
      series.push({ type: 'custom', id: `__annotation-${series.length}`, silent: true, tooltip: { show: false }, z: 5, clip: true, data: [[annotation.x, annotation.y]], renderItem: (_params, api) => {
        const center = api.coord([annotation.x, annotation.y])
        const edge = api.coord([annotation.x + annotation.radiusX, annotation.y + annotation.radiusY])
        const rx = Math.abs(edge[0] - center[0]), ry = Math.abs(edge[1] - center[1])
        return { type: 'group', children: [{ type: 'ellipse', shape: { cx: center[0], cy: center[1], rx, ry }, style: { fill: rgba(c, 0.08), stroke: c, lineWidth: 1.5, lineDash: [5, 3] } }, ...(annotation.label ? [{ type: 'text', x: center[0], y: center[1] - ry - 8, style: { text: annotation.label, fill: foreground, fontSize: 11, align: 'center', verticalAlign: 'bottom' } }] : [])] }
      } })
    }
  }
  if (series[0] && !radial) {
    if (areas.length) series[0].markArea = { silent: true, data: areas }
    if (lines.length) series[0].markLine = { silent: true, symbol: 'none', data: lines }
  }
  const namedSeries = series.filter(s => s.name)
  const showLegend = radial || namedSeries.length > 1
  const valueAxis = { type: 'value', axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: muted, fontSize: 11, formatter: axisFormatter }, splitLine: { lineStyle: { color: grid } }, nameTextStyle: { color: muted, fontSize: 11 }, nameLocation: 'middle', nameGap: 45 }
  const categoryAxis = { type: 'category', data: config.labels, axisLine: { lineStyle: { color: grid } }, axisTick: { show: false }, axisLabel: { color: muted, fontSize: 11, hideOverlap: true, width: 110, overflow: 'truncate' }, splitLine: { show: false }, nameTextStyle: { color: muted, fontSize: 11 }, nameLocation: 'middle', nameGap: 35 }
  const numericX = ['scatter', 'histogram'].includes(config.type)
  const xAxis = horizontal ? { ...valueAxis, name: config.xLabel } : numericX ? { ...valueAxis, name: config.xLabel, scale: true, axisLabel: { ...valueAxis.axisLabel, formatter: new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, notation: 'compact' }).format } } : { ...categoryAxis, name: config.xLabel }
  const yAxis = horizontal ? { ...categoryAxis, name: config.yLabel, inverse: true } : { ...valueAxis, name: config.yLabel || (config.type === 'histogram' ? 'Count' : '') }
  if (config.type === 'histogram') { yAxis.minInterval = 1; yAxis.axisLabel = { ...yAxis.axisLabel, formatter: new Intl.NumberFormat('en-US', { notation: 'compact' }).format } }
  const methodNote = config.trend ? config.trend.method === 'linear' ? 'Linear least-squares fit' : `${config.trend.window}-point trailing moving average` : ''
  const option = {
    backgroundColor: dark ? '#151d29' : '#ffffff', color: palette,
    animation, animationDuration: 350, textStyle: { fontFamily: 'system-ui, -apple-system, sans-serif', color: foreground },
    title: { text: config.title, subtext: [config.subtitle, methodNote].filter(Boolean).join(' · '), left: 20, top: 16, textStyle: { fontSize: 15, fontWeight: 600, color: foreground, width: Math.max(140, width - 48), height: 40, lineHeight: 20, overflow: 'break', lineOverflow: 'truncate' }, subtextStyle: { fontSize: 11, color: muted, width: Math.max(140, width - 48), height: 32, overflow: 'break', lineOverflow: 'truncate', lineHeight: 16 }, itemGap: 7 },
    aria: { enabled: true, description: `${config.title}. ${config.subtitle} ${config.type} chart. ${namedSeries.map(s => s.name).join(', ')}. ${methodNote}.` },
    legend: { show: showLegend, type: 'scroll', bottom: 10, left: 'center', data: radial ? config.labels : namedSeries.map(s => s.name), icon: 'roundRect', itemWidth: 14, itemHeight: 8, textStyle: { color: muted, fontSize: 11 } },
    tooltip: { trigger: radial || config.type === 'scatter' || config.type === 'histogram' ? 'item' : 'axis', renderMode: 'richText', confine: true, backgroundColor: dark ? '#202c3d' : '#ffffff', borderColor: grid, textStyle: { color: foreground, fontSize: 12 }, valueFormatter: value => typeof value === 'number' ? formatter(value) : value === null ? 'No data' : String(value), axisPointer: { type: config.type === 'bar' ? 'shadow' : 'line', lineStyle: { color: muted, type: 'dashed' }, shadowStyle: { color: dark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.025)' } } },
    grid: { left: 24, right: 32, top: config.subtitle || methodNote ? 114 : 76, bottom: showLegend ? 62 : 38, outerBoundsMode: 'same', outerBoundsContain: 'all' },
    ...(!radial ? { xAxis, yAxis } : {}), series
  }
  if (config.type === 'histogram') option.tooltip.formatter = params => {
    const [from, to, count] = params.value
    return `${params.seriesName}\n${formatter(from)} – ${formatter(to)}\n${count.toLocaleString('en-US')} observations`
  }
  if (config.type === 'scatter') option.tooltip.formatter = params => {
    const [x, y] = params.value
    return `${params.seriesName}\n${config.xLabel || 'X'}: ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(x)}\n${config.yLabel || 'Y'}: ${formatter(y)}`
  }
  return option
}

const string = { type: 'string' }, number = { type: 'number' }, colorSchema = { type: 'string', description: 'Named color (blue, green, red, orange, purple, teal, etc.) or #RRGGBB.' }
export const advancedChartToolSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['advanced'] }, version: { type: 'integer', enum: [1] },
    type: { type: 'string', enum: TYPES }, title: string, subtitle: string,
    labels: { type: 'array', maxItems: 1000, items: string, description: 'Unique category labels, one for every value. Omit for scatter and histogram.' },
    series: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', additionalProperties: false, properties: {
      id: { ...string, description: 'Stable identifier used for later styling updates.' }, name: string,
      type: { type: 'string', enum: ['bar', 'line', 'scatter'] },
      data: { type: 'array', maxItems: 10000, items: { anyOf: [{ type: 'number' }, { type: 'null' }, { type: 'array', items: number, minItems: 2, maxItems: 2 }] }, description: 'Exact source values; null means missing. Scatter uses [x,y] pairs. Histogram uses raw numeric samples (never pre-binned counts).' },
      color: colorSchema, lineWidth: { ...number, minimum: 0.5, maximum: 8 }, lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'] }, markerSize: { ...number, minimum: 0, maximum: 24 }, fillOpacity: { ...number, minimum: 0, maximum: 1 }
    }, required: ['id', 'name', 'data'] } },
    xLabel: string, yLabel: string, orientation: { type: 'string', enum: ['vertical', 'horizontal'] }, stacked: { type: 'boolean' },
    palette: { type: 'array', minItems: 1, maxItems: 12, items: colorSchema, description: 'Overrides preset colors. Use ["green"] for an all-green chart; explicit series and trend colors take precedence.' },
    format: { type: 'string', enum: ['number', 'percent', 'currency'], description: 'Y-value display format (horizontal: X). Percent values are fractions, e.g. 0.25 = 25%.' }, currency: { ...string, description: 'ISO currency code such as USD.' },
    histogram: { type: 'object', additionalProperties: false, properties: { bins: { type: 'integer', minimum: 1, maximum: 60 } } },
    trend: { type: ['object', 'null'], additionalProperties: false, properties: { seriesId: string, method: { type: 'string', enum: ['movingAverage', 'linear'] }, window: { type: 'integer', minimum: 2, maximum: 100 }, color: colorSchema, lineWidth: { ...number, minimum: 0.5, maximum: 8 }, lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'] }, markerSize: { ...number, minimum: 0, maximum: 24 } }, required: ['seriesId', 'method'], description: 'Computed locally from the source series. Linear uses least squares; movingAverage uses a trailing full window. A trend across category labels uses equally spaced category positions.' },
    annotations: { type: 'array', maxItems: 12, items: { type: 'object', additionalProperties: false, properties: {
      type: { type: 'string', enum: ['range', 'line', 'ellipse'] }, axis: { type: 'string', enum: ['x', 'y'] },
      from: { anyOf: [number, string] }, to: { anyOf: [number, string] }, value: { anyOf: [number, string] },
      x: number, y: number, radiusX: number, radiusY: number, label: string, color: colorSchema
    }, required: ['type'], description: 'range: axis/from/to; line: axis/value; ellipse: x/y/radiusX/radiusY in scatter data units. An ellipse highlights an observed region, not automatic statistical clustering.' } }
  }, required: ['type', 'series']
}
