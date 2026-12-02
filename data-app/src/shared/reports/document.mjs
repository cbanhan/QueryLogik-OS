import { buildAdvancedChartOption, normalizeAdvancedChart } from '../advancedCharts.mjs'
import { renderChartOptionSvg } from '../chartSvg.mjs'

const PALETTE = ['#2563eb', '#7c3aed', '#059669', '#d97706', '#dc2626', '#0891b2', '#9333ea', '#65a30d']
export const REPORT_WIDTH = 794
export function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
function safeColor(value) {
  return typeof value === 'string' && /^(#[\da-f]{3,8}|rgba?\([\d.,%\s]+\)|[a-z]{3,20})$/i.test(value) ? value : undefined
}
function colors(value) { return Array.isArray(value) ? value.map(safeColor) : safeColor(value) }
export function normalizeChartSpecs(chartSpecs) {
  if (!Array.isArray(chartSpecs)) return []
  return chartSpecs.slice(0, 12).map((chart, index) => chart?.kind === 'advanced' ? normalizeAdvancedChart(chart) : ({
    id: String(chart?.id || `chart-${index + 1}`),
    type: ['bar', 'line', 'pie', 'doughnut'].includes(chart?.type) ? chart.type : 'bar',
    title: String(chart?.title || chart?.label || `Chart ${index + 1}`).slice(0, 120),
    labels: Array.isArray(chart?.labels) ? chart.labels.map(label => String(label).slice(0, 80)).slice(0, 60) : [],
    datasets: Array.isArray(chart?.datasets) ? chart.datasets.slice(0, 6).map((dataset, i) => ({
      label: String(dataset?.label || `Series ${i + 1}`).slice(0, 80),
      backgroundColor: colors(dataset?.backgroundColor), borderColor: colors(dataset?.borderColor),
      data: Array.isArray(dataset?.data) ? dataset.data.slice(0, 60).map(value => {
        if (value === null || value === undefined || value === '') return null
        const num = Number(value)
        return Number.isFinite(num) ? num : null
      }) : []
    })) : []
  })).filter(chart => chart.kind === 'advanced' || chart.labels.length && chart.datasets.some(d => d.data.length))
}

export function reportChartOption(chart) {
  if (chart.kind === 'advanced') return buildAdvancedChartOption(chart, { dark: false, animation: false, width: 704 })
  const radial = ['pie', 'doughnut'].includes(chart.type)
  const colorAt = (value, i, fallback) => (Array.isArray(value) ? value[i] : value) || fallback
  return {
    color: PALETTE, backgroundColor: '#fff', animation: false,
    textStyle: { fontFamily: 'system-ui, sans-serif', fontSize: 12, color: '#475569' },
    legend: { show: true, data: radial ? chart.labels : chart.datasets.map(d => d.label) },
    grid: { left: 24, right: 24, top: 24, bottom: 45, outerBoundsMode: 'same', outerBoundsContain: 'all' },
    ...(!radial ? {
      xAxis: { type: 'category', data: chart.labels, axisLabel: { hideOverlap: true, width: 120, overflow: 'truncate' } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#e2e8f0' } } }
    } : {}),
    series: chart.datasets.map((dataset, i) => ({
      name: dataset.label, type: radial ? 'pie' : chart.type,
      ...(radial ? {
        radius: chart.datasets.length > 1
          ? [`${15 + i * 65 / chart.datasets.length}%`, `${15 + (i + 0.85) * 65 / chart.datasets.length}%`]
          : chart.type === 'doughnut' ? ['45%', '75%'] : ['0%', '75%'],
        label: { show: chart.datasets.length === 1, formatter: '{b}', width: 130, overflow: 'truncate' },
        avoidLabelOverlap: true
      } : { connectNulls: false, barMaxWidth: 48, symbolSize: 5, ...(chart.type === 'line' ? { lineStyle: { color: colorAt(dataset.borderColor, 0, colorAt(dataset.backgroundColor, 0, PALETTE[i % PALETTE.length])) } } : {}) }),
      data: chart.labels.map((label, j) => ({
        name: label, value: dataset.data[j] ?? null,
        itemStyle: { color: colorAt(dataset.backgroundColor, j, PALETTE[(radial ? j : i) % PALETTE.length]) }
      })),
      itemStyle: { color: colorAt(dataset.backgroundColor, 0, PALETTE[i % PALETTE.length]) }
    }))
  }
}
function chartSection(chart) {
  if (['pie', 'doughnut'].includes(chart.type) && chart.datasets?.length > 1) {
    return chart.datasets.map(dataset => chartSection({ ...chart, title: `${chart.title} — ${dataset.label}`, datasets: [dataset] })).join('\n')
  }
  const option = reportChartOption(chart)
  const radial = ['pie', 'doughnut'].includes(chart.type)
  const entries = (option.legend?.show ? option.legend.data : []) || []
  const legend = entries.map((name, index) => {
    const series = option.series.find(s => s.name === name)
    const radialColor = option.series[0]?.data[index]?.itemStyle?.color
    const color = safeColor(radial ? radialColor : series?.lineStyle?.color || series?.itemStyle?.color) || option.color?.[index % option.color.length] || PALETTE[index % PALETTE.length]
    return `<li><span style="background:${escapeHtml(color)}"></span>${escapeHtml(name)}</li>`
  }).join('')
  const subtitle = option.title?.subtext || chart.subtitle || ''
  // Titles and legends are HTML so they wrap without truncation or scroll controls.
  option.title = { show: false }
  option.legend = { show: false }
  if (option.grid) option.grid = { ...option.grid, top: 24, bottom: 45 }
  return `<section class="ql-report-chart"><h2>${escapeHtml(chart.title)}</h2>${subtitle ? `<p class="ql-chart-subtitle">${escapeHtml(subtitle)}</p>` : ''}${renderChartOptionSvg(option)}${legend ? `<ul class="ql-chart-legend">${legend}</ul>` : ''}</section>`
}

export const REPORT_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: white; color: #0f172a; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.ql-report-page { display: flow-root; width: 100%; max-width: ${REPORT_WIDTH}px; margin: 0 auto; padding: 45px; background: white; overflow-wrap: anywhere; }
h1, h2, h3 { color: #0f172a; line-height: 1.2; }
h1 { font-size: 30px; margin: 0 0 18px; }
h2 { font-size: 20px; margin: 24px 0 10px; }
h3 { font-size: 16px; margin: 18px 0 8px; }
p, li { color: #334155; }
p { margin: 0 0 12px; }
ul, ol { padding-left: 22px; }
table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px; table-layout: auto; }
th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; overflow-wrap: anywhere; }
th { background: #f8fafc; color: #475569; font-weight: 650; }
img, svg, canvas, table { max-width: 100%; }
main, header, section, article, div { overflow: visible !important; }
.metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 18px 0; }
.metric-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; background: #f8fafc; }
.metric-label { color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
.metric-value { font-size: 26px; font-weight: 750; margin-top: 5px; }
.ql-report-chart { margin: 22px 0; padding: 14px; border: 1px solid #e2e8f0; border-radius: 12px; }
.ql-report-chart h2 { font-size: 18px; margin: 0 0 8px; }
.ql-report-chart svg { display: block; width: 100%; height: auto; }
.ql-chart-subtitle { font-size: 12px; color: #64748b; }
.ql-chart-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; list-style: none; margin: 10px 0 0; padding: 0; font-size: 12px; }
.ql-chart-legend li { display: flex; gap: 6px; align-items: baseline; max-width: 100%; }
.ql-chart-legend span { display: inline-block; flex: 0 0 12px; width: 12px; height: 8px; border-radius: 2px; }
body, main, header, section { min-height: 0 !important; }
[style*="vh"], [style*="min-height:100"], [style*="min-height: 100"] { min-height: auto !important; height: auto !important; }
[style*="position:absolute"], [style*="position: absolute"], [style*="position:fixed"], [style*="position: fixed"], [style*="position:sticky"], [style*="position: sticky"] { position: static !important; }
.hero, .cover, .spacer { min-height: auto !important; }
.ql-report-page > :first-child { margin-top: 0; }
.ql-report-page > :last-child { margin-bottom: 0; }
@page { size: A4; margin: 12mm; }
@media print {
  html, body { width: auto; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .ql-report-page { width: auto; max-width: none; padding: 0; margin: 0; }
  h1, h2, h3, thead { break-after: avoid; }
  p, li { orphans: 3; widows: 3; }
  .ql-report-chart, .metric-card, tr { break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  table, tbody, .ql-report-page { break-inside: auto; }
  .ql-report-page > :last-child { break-after: auto !important; }
  .ql-report-page > p:empty, .ql-report-page > div:empty, .ql-report-page > section:empty { display: none; }
}
`

export function buildReportExportHtml(report = {}) {
  const chartHtml = normalizeChartSpecs(report.chartSpecs).map(chartSection).join('\n')
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${escapeHtml(report.title || 'Report')}</title><style>${REPORT_CSS}</style></head><body><main class="ql-report-page">${report.html || ''}${chartHtml}</main></body></html>`
}
