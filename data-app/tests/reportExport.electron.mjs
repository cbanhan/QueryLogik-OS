// Real Electron rendering; run npm run test:report-export (requires Poppler).
import { app, nativeImage, session } from 'electron'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildReportExportHtml, REPORT_WIDTH } from '../src/shared/reports/document.mjs'
import { renderReportInHiddenWindow } from '../src/main/reports/exportWindow.js'
import { captureReportPng, REPORT_PDF_OPTIONS } from '../src/main/reports/capture.mjs'

const output = process.env.REPORT_TEST_OUTPUT
const chart = type => ({ type, title: `${type} · Actual and budget`, labels: ['North', 'South', 'East'], datasets: [
  { label: 'Actual revenue', data: type === 'pie' || type === 'doughnut' ? [20, 15, 30] : [20, -15, 30], backgroundColor: ['pie', 'doughnut'].includes(type) ? ['#059669', '#7c3aed', '#2563eb'] : '#059669' },
  { label: 'Budget revenue', data: [25, 10, 30], backgroundColor: ['pie', 'doughnut'].includes(type) ? ['#059669', '#7c3aed', '#2563eb'] : '#7c3aed' }
] })
function table(rows) { return `<table><thead><tr><th>Record</th><th>Description</th><th>Amount</th></tr></thead><tbody>${Array.from({ length: rows }, (_, i) => `<tr><td>Row ${i + 1}</td><td>Quarterly revenue observation</td><td>${i + 1}</td></tr>`).join('')}</tbody></table>` }
const fixtures = {
  short: { html: '<h1>Quarterly performance</h1><p>Revenue improved while costs remained stable.</p><div class="metric-grid"><div class="metric-card"><div class="metric-label">Revenue</div><div class="metric-value">$125,000</div></div><div class="metric-card"><div class="metric-label">Growth</div><div class="metric-value">12%</div></div></div>' },
  charts: { html: '<h1>Regional performance</h1><p>All chart types, both datasets, and negative values must survive export.</p>', chartSpecs: ['bar', 'line', 'pie', 'doughnut'].map(chart) },
  table: { html: `<h1>Detailed observations</h1>${table(90)}`, chartSpecs: [{ kind: 'advanced', type: 'line', title: 'Revenue by business division', labels: ['Jan', 'Feb', 'Mar'], series: Array.from({ length: 6 }, (_, i) => ({ name: `Business division ${i + 1} with a longer legend label`, data: [i + 1, i + 3, i + 4] })) }] },
  'boundary-fit': { html: Array.from({ length: 32 }, (_, i) => `<p style="height:32px;margin:0">Boundary row ${i + 1}</p>`).join('') },
  'boundary-over': { html: Array.from({ length: 33 }, (_, i) => `<p style="height:32px;margin:0">Boundary row ${i + 1}</p>`).join('') },
  tall: { html: `<h1>Complete long report</h1>${table(300)}<p>END OF LONG REPORT</p>` }
}
app.on('window-all-closed', () => {})
async function checkExportIsolation() {
  let requests = 0
  const server = createServer((_request, response) => {
    requests++
    response.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let win
  try {
    // Deliberately omit document CSP to verify the export window's own policy.
    const src = 'http://127.0.0.1:' + server.address().port + '/image'
    win = await renderReportInHiddenWindow('<p>Local export</p><img src="' + src + '">')
    assert.notEqual(win.webContents.session, session.defaultSession)
    assert.equal(win.webContents.session.isPersistent(), false)
    assert.equal(requests, 0, 'static exports must not request external resources')
    assert.equal(await win.webContents.executeJavaScript('window.open("about:blank") === null'), true)
    console.log('Export isolation passed: in-memory partition, blocked network and popups')
  } finally {
    win?.destroy()
    server.close()
  }
}
async function main() {
await app.whenReady()
try {
  await checkExportIsolation()
  const preview = await renderReportInHiddenWindow('<html><body>Preview renderer test</body></html>', { width: REPORT_WIDTH })
  try {
    const browserModule = readFileSync(process.env.REPORT_BROWSER_MODULE, 'utf8')
    const html = await preview.webContents.executeJavaScript(browserModule + '\n;ReportDocument.buildReportExportHtml(' + JSON.stringify(fixtures.charts) + ')')
    assert.match(html, /Actual revenue/)
    assert.equal((html.match(/class="ql-report-chart"/g) || []).length, 6)
    console.log('Browser preview renderer: all six chart panels generated successfully')
  } finally { preview.destroy() }
  for (const [name, report] of Object.entries(fixtures)) {
    const html = buildReportExportHtml(report)
    const win = await renderReportInHiddenWindow(html, { width: REPORT_WIDTH })
    try {
      const pdfPath = join(output, `${name}.pdf`)
      writeFileSync(pdfPath, await win.webContents.printToPDF(REPORT_PDF_OPTIONS))
      const pages = Number(execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)[1])
      const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' })
      for (const page of text.split('\f').filter((_, i, all) => i < all.length - 1)) assert.ok(page.trim(), `${name}: blank PDF page`)
      if (name === 'short' || name === 'boundary-fit') assert.equal(pages, 1, name)
      if (name === 'boundary-over') assert.equal(pages, 2)
      if (name === 'table') {
        assert.match(text, /Row 90/)
        assert.match(text, /Business division 6 with a longer legend label/)
        assert.ok((text.match(/Description/g) || []).length >= 3, 'table headers repeat')
      }
      if (name === 'tall') assert.match(text, /END OF LONG REPORT/)
      const png = await captureReportPng(win)
      writeFileSync(join(output, `${name}.png`), png)
      const size = nativeImage.createFromBuffer(png).getSize()
      assert.equal(size.width, REPORT_WIDTH * 2)
      if (name === 'short') assert.ok(size.height < 1800, 'short PNG has no forced 900px viewport')
      if (name === 'tall') {
        assert.ok(size.height > 16000, 'long PNG exceeds former 8000px cutoff')
        const tail = nativeImage.createFromBuffer(png).crop({ x: 0, y: size.height - 240, width: size.width, height: 240 })
        writeFileSync(join(output, 'tall-tail.png'), tail.toPNG())
        assert.ok(tail.toBitmap().some((value, index) => index % 4 !== 3 && value < 100), 'long PNG retains footer content')
        await assert.rejects(() => captureReportPng(win, { maxPixels: 10 }), /too large/)
      }
      // Different tile boundaries must produce the same pixels, including seams.
      if (name === 'short') {
        const alternate = await captureReportPng(win, { tileHeight: 101 })
        assert.deepEqual(nativeImage.createFromBuffer(alternate).toBitmap(), nativeImage.createFromBuffer(png).toBitmap())
      }
      console.log(`${name}: ${pages} PDF pages; PNG ${size.width} × ${size.height}`)
    } finally { win.destroy() }
  }
  console.log(`Rendered fixtures: ${output}`)
} catch (error) { console.error(error); process.exitCode = 1 }
finally { app.exit(process.exitCode || 0) }

}
main().catch(error => { console.error(error); app.exit(1) })
