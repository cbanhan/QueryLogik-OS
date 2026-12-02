import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReportExportHtml, normalizeChartSpecs, reportChartOption } from '../src/shared/reports/document.mjs'

const classic = type => ({ type, title: 'Revenue', labels: ['North', 'South'], datasets: [
  { label: 'Actual', data: [25, -10], backgroundColor: '#059669' },
  { label: 'Budget', data: [20, null], backgroundColor: '#7c3aed' }
] })
test('classic exports preserve chart type, every series, negative values and missing values', () => {
  for (const type of ['bar', 'line']) {
    const [chart] = normalizeChartSpecs([classic(type)])
    const option = reportChartOption(chart)
    assert.equal(option.series.length, 2)
    assert.equal(option.series[0].type, type)
    assert.equal(option.series[0].data[1].value, -10)
    assert.equal(type === 'line' ? option.series[0].lineStyle.color : option.series[0].itemStyle.color, '#059669')
    assert.equal(option.series[1].data[1].value, null)
    const html = buildReportExportHtml({ chartSpecs: [chart] })
    assert.match(html, /Actual/); assert.match(html, /Budget/)
    assert.match(html, /#059669/); assert.match(html, /#7c3aed/)
  }
})
test('pie and doughnut keep radial geometry and render every dataset', () => {
  for (const type of ['pie', 'doughnut']) {
    const input = classic(type); input.datasets[0].data = [25, 10]
    const [chart] = normalizeChartSpecs([input])
    const option = reportChartOption(chart)
    assert.equal(option.series[0].type, 'pie')
    assert.notDeepEqual(option.series[0].radius, option.series[1].radius)
    const html = buildReportExportHtml({ chartSpecs: [chart] }); assert.match(html, /Revenue — Actual/); assert.match(html, /Revenue — Budget/)
  }
})
test('report legends retain full long names and print document has controlled pagination', () => {
  const title = 'Full legend name '.repeat(4)
  const html = buildReportExportHtml({ html: '<h1>Overview</h1>', chartSpecs: [{ kind: 'advanced', type: 'bar', title: 'Comparison', labels: ['A'], series: [{ name: title, data: [1] }, { name: 'Other', data: [2] }] }] })
  assert.ok(html.includes(title.trim()))
  assert.match(html, /@page \{ size: A4; margin: 12mm;/)
  assert.match(html, /break-inside: avoid/)
  assert.match(html, /table-header-group/)
  assert.match(html, /Content-Security-Policy/)
})
