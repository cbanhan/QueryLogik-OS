import test from 'node:test'
import assert from 'node:assert/strict'
import { renderAdvancedChartSvg } from '../src/main/charts/export.mjs'
import { normalizeChartSpecs, buildReportExportHtml } from '../src/main/reports/exportHtml.js'
const config = { kind: 'advanced', type: 'combo', title:'Sales <overview>', labels:['Jan','Feb','Mar'], series:[
  {id:'sales',name:'Sales',type:'bar',color:'blue',data:[10,-5,30]},
  {id:'trend',name:'Trend',type:'line',color:'green',data:[8,12,19]}
] }
test('SVG and report exports preserve mixed series and custom colors', () => {
  const svg = renderAdvancedChartSvg(config)
  assert.match(svg, /<svg/)
  assert.match(svg, /#3b82f6/)
  assert.match(svg, /#16a34a/)
  assert.match(svg, /Sales &lt;overview&gt;/)
  assert.equal(normalizeChartSpecs([config])[0].series.length,2)
  const html = buildReportExportHtml({html:'<p>Report</p>',chartSpecs:[config]})
  assert.match(html, /#16a34a/)
  assert.match(html, /#3b82f6/)
})
test('scatter ellipse and histogram exports render with native local SVG', () => {
  for (const chart of [
    {type:'scatter',series:[{id:'s',data:[[1,2],[2,3],[3,2]]}],annotations:[{type:'ellipse',x:2,y:2,radiusX:1,radiusY:1,label:'Selected group'}]},
    {type:'histogram',series:[{id:'s',data:[1,2,2,3,4,9]}],annotations:[{type:'range',axis:'x',from:1,to:4,label:'Repeat purchases'}]}
  ]) assert.match(renderAdvancedChartSvg(chart), /<svg/)
})

test('comparative bar and line exports retain year legend labels and color keys', () => {
  for (const type of ['bar', 'line']) {
    const svg = renderAdvancedChartSvg({ kind: 'advanced', type, title: 'Interest rate comparison',
      labels: ['Jun', 'Jul'], series: [
        { id: 'y2024', name: '2024', type, color: 'blue', data: [8.6, 9.1] },
        { id: 'y2025', name: '2025', type, color: 'green', data: [6.7, 5.9] }
      ] })
    assert.match(svg, />2024<\/text>/)
    assert.match(svg, />2025<\/text>/)
    assert.match(svg, /#3b82f6/)
    assert.match(svg, /#16a34a/)
  }
})
