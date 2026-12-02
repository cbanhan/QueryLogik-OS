import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeAdvancedChart, patchAdvancedChart, buildAdvancedChartOption, histogramBins, computeTrend } from '../src/shared/advancedCharts.mjs'

const bar = () => ({ type: 'bar', title: 'Purchases', labels: ['Jan', 'Feb', 'Mar', 'Apr'], series: [{ id: 'orders', name: 'Orders', data: [2, 4, 6, 8] }] })

test('normalization preserves source data and explicit user colors; rendering adds a computed trend', () => {
  const input = { ...bar(), series: [{ ...bar().series[0], color: 'blue' }], trend: { seriesId: 'orders', method: 'linear', color: 'green' } }
  const before = structuredClone(input)
  const normalized = normalizeAdvancedChart(input)
  assert.deepEqual(input, before)
  assert.equal(normalized.series[0].color, '#3b82f6')
  const options = buildAdvancedChartOption(normalized)
  assert.equal(options.series[0].type, 'bar')
  assert.equal(options.series[1].type, 'line')
  assert.deepEqual(options.series[1].data, [2, 4, 6, 8])
  assert.equal(options.series[1].lineStyle.color, '#16a34a')
  assert.match(options.series[1].name, /linear fit/)
  assert.deepEqual(normalized.series[0].data, before.series[0].data)
})

test('patches update a series by ID without reconstructing source data or mutating input', () => {
  const original = normalizeAdvancedChart({ ...bar(), trend: { seriesId: 'orders', method: 'linear', color: 'green' } })
  const originalJSON = JSON.stringify(original)
  const changed = patchAdvancedChart(original, { series: [{ id: 'orders', color: '#f80' }], trend: { color: 'blue' } })
  assert.deepEqual(changed.series[0].data, original.series[0].data)
  assert.equal(changed.series[0].color, '#ff8800')
  assert.equal(changed.trend.color, '#3b82f6')
  assert.equal(changed.trend.method, 'linear')
  assert.equal(JSON.stringify(original), originalJSON)
  assert.equal(patchAdvancedChart(changed, { trend: null }).trend, undefined)
  assert.throws(() => patchAdvancedChart(original, { series: [{ id: 'wrong', color: 'green' }] }), /not found/)
  assert.throws(() => patchAdvancedChart(original, { series: [{ id: 'orders' }, { id: 'orders' }] }), /same series twice/)
})

test('moving averages use a complete trailing window and preserve missing-value gaps', () => {
  assert.deepEqual(computeTrend({ data: [2, 4, 6, null, 10, 12, 14] }, { method: 'movingAverage', window: 3 }), [null, null, 4, null, null, null, 12])
  const option = buildAdvancedChartOption({ ...bar(), trend: { seriesId: 'orders', method: 'movingAverage', window: 2 } })
  assert.deepEqual(option.series[1].data, [null, 3, 5, 7])
  assert.match(option.title.subtext, /2-point trailing moving average/)
  assert.equal(option.series[1].connectNulls, false)
})

test('scatter regression uses actual numeric x positions, including uneven spacing', () => {
  assert.deepEqual(computeTrend({ type: 'scatter', data: [[1, 3], [2, 5], [10, 21]] }, { method: 'linear' }), [[1, 3], [10, 21]])
  assert.deepEqual(computeTrend({ type: 'scatter', data: [[2, 1], [2, 3]] }, { method: 'linear' }), [])
})

test('histogram counts each sample once, includes the maximum, ignores nulls and keeps raw data', () => {
  const bins = histogramBins([0, 1, 2, 3, 4, null], 2)
  assert.deepEqual(bins, [[0, 2, 2], [2, 4, 3]])
  assert.equal(histogramBins([5, 5, 5], 4).reduce((n, bin) => n + bin[2], 0), 3)
  assert.deepEqual(histogramBins([], 3), [])
  const config = normalizeAdvancedChart({ type: 'histogram', series: [{ id: 'delay', name: 'Days to purchase', data: [1, 2, 3, 4, null] }], histogram: { bins: 2 }, annotations: [{ type: 'range', axis: 'x', from: 1, to: 3, label: 'Common interval' }] })
  const options = buildAdvancedChartOption(config)
  assert.equal(options.series[0].type, 'custom')
  assert.equal(options.xAxis.type, 'value')
  assert.equal(options.yAxis.minInterval, 1)
  assert.equal(options.series[0].markArea.data[0][0].xAxis, 1)
  assert.deepEqual(config.series[0].data, [1, 2, 3, 4, null])
})

test('ellipse annotations use chart coordinates, so their bounds resize with the plot', () => {
  const option = buildAdvancedChartOption({ type: 'scatter', series: [{ id: 'customers', type: 'scatter', name: 'Customers', data: [[5, 10], [6, 11]] }], annotations: [{ type: 'ellipse', x: 5, y: 10, radiusX: 2, radiusY: 3, label: 'Highlighted region', color: 'orange' }] })
  const annotation = option.series[1]
  assert.equal(annotation.silent, true)
  assert.equal(annotation.tooltip.show, false)
  const rendered = annotation.renderItem({}, { coord: ([x, y]) => [x * 10, y * -5] })
  assert.deepEqual(rendered.children[0].shape, { cx: 50, cy: -50, rx: 20, ry: 15 })
  assert.equal(rendered.children[1].style.text, 'Highlighted region')
})

test('horizontal charts retain proper quantitative and category axes and annotations', () => {
  const option = buildAdvancedChartOption({ ...bar(), orientation: 'horizontal', annotations: [{ type: 'range', axis: 'y', from: 'Jan', to: 'Mar' }, { type: 'line', axis: 'x', value: 5, label: 'Target' }] })
  assert.equal(option.xAxis.type, 'value')
  assert.equal(option.yAxis.type, 'category')
  assert.equal(option.series[0].markLine.data[0].xAxis, 5)
})

test('theme, monochrome palette and numeric formats are shared by preview and export', () => {
  const dark = buildAdvancedChartOption({ ...bar(), palette: ['green'], format: 'currency', currency: 'USD' }, { dark: true })
  assert.equal(dark.series[0].itemStyle.color, '#16a34a')
  assert.equal(dark.tooltip.renderMode, 'richText')
  assert.equal(dark.yAxis.axisLabel.formatter(1250), '$1.25K')
  assert.equal(dark.backgroundColor, '#151d29')
  assert.equal(dark.animation, false)
  const percent = buildAdvancedChartOption({ ...bar(), format: 'percent' })
  assert.equal(percent.tooltip.valueFormatter(0.25), '25%')
})

test('empty results and nulls remain empty or missing rather than fabricated zeros', () => {
  const empty = normalizeAdvancedChart({ type: 'bar', labels: [], series: [{ id: 'empty', data: [] }] })
  assert.deepEqual(buildAdvancedChartOption(empty).series[0].data, [])
  const missing = normalizeAdvancedChart({ ...bar(), series: [{ id: 'orders', data: [null, -1, 0, 2] }] })
  assert.deepEqual(missing.series[0].data, [null, -1, 0, 2])
})

test('reject invalid, oversized and executable chart input instead of silently truncating it', () => {
  assert.throws(() => normalizeAdvancedChart({ ...bar(), series: [{ id: 's', data: [1, 2, NaN, 4] }] }), /finite/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), series: [{ id: 's', data: [1, 2, Infinity, 4] }] }), /finite/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), series: [{ id: 's', data: [1, 2, '3', 4] }] }), /finite/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), series: [{ id: 's', data: [1, 2, 3, 4], color: 'url(https://example.com)' }] }), /color/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), tooltip: { formatter: 'alert(1)' } }), /Unsupported/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), version: 2 }), /version/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), labels: ['same', 'same', 'a', 'b'] }), /unique/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), labels: ['only one'] }), /one value per category/)
  assert.throws(() => normalizeAdvancedChart({ type: 'histogram', series: [{ data: Array(10001).fill(1) }] }), /10,000/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), annotations: [{ type: 'ellipse', x: 1, y: 1, radiusX: 1, radiusY: 1 }] }), /scatter/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), annotations: [{ type: 'line', axis: 'x', value: 'missing' }] }), /existing category/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), annotations: [{ type: 'range', axis: 'y', from: 10, to: 2 }] }), /Range start/)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), type: 'pie', series: [{ id: 's', data: [-1, 2, 3, 4] }] }), /negative/)
})

test('adding a distinct metric turns bars into a combination without changing original values', () => {
  const original = normalizeAdvancedChart(bar())
  const combined = patchAdvancedChart(original, { type: 'combo', series: [{ id: 'returns', name: 'Returns', type: 'line', data: [1, 2, 1, 3], color: 'green' }] })
  const option = buildAdvancedChartOption(combined)
  assert.deepEqual(combined.series[0].data, [2, 4, 6, 8])
  assert.deepEqual(option.series.map(s => s.type), ['bar', 'line'])
  assert.equal(original.type, 'bar')
  assert.throws(() => patchAdvancedChart(original, { type: 'combo', series: [{ id: 'returns', type: 'line', data: [1] }] }), /one value per category/)
})

test('computed trend line styling is independently editable and insufficient fits are rejected', () => {
  const config = normalizeAdvancedChart({ ...bar(), trend: { seriesId: 'orders', method: 'linear' } })
  const updated = patchAdvancedChart(config, { trend: { lineWidth: 5, lineStyle: 'dotted', markerSize: 7, color: 'green' } })
  const trend = buildAdvancedChartOption(updated).series[1]
  assert.deepEqual(trend.lineStyle, { width: 5, type: 'dotted', color: '#16a34a' })
  assert.equal(trend.symbolSize, 7)
  assert.equal(trend.showSymbol, true)
  assert.throws(() => normalizeAdvancedChart({ ...bar(), trend: { seriesId: 'orders', method: 'movingAverage', window: 20 } }), /Insufficient/)
})
