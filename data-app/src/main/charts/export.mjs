export { renderAdvancedChartSvg } from '../../shared/chartSvg.mjs'

export function advancedChartExportHtml(svg) {
  return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>html,body{margin:0;background:white;width:1200px;height:720px}svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`
}
