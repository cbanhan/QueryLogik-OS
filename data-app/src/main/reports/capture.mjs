import { nativeImage } from 'electron'

export const REPORT_PDF_OPTIONS = {
  printBackground: true,
  pageSize: 'A4',
  preferCSSPageSize: true,
  margins: { top: 12 / 25.4, bottom: 12 / 25.4, left: 12 / 25.4, right: 12 / 25.4 }
}

export async function waitForReportLayout(win) {
  await win.webContents.executeJavaScript(`(async () => {
    const ready = async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, image => image.decode().catch(() => {})));
      let previous = '', stable = 0;
      for (let i = 0; i < 120; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const page = document.querySelector('.ql-report-page') || document.body;
        const bounds = page.getBoundingClientRect();
        const size = [bounds.width, bounds.height, page.scrollWidth, page.scrollHeight].join(':');
        stable = size === previous ? stable + 1 : 0;
        if (stable >= 3) return;
        previous = size;
      }
      throw new Error('The report layout did not settle. Please try again.');
    };
    let timer;
    try {
      await Promise.race([ready(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Report rendering timed out.')), 10000); })]);
    } finally { clearTimeout(timer); }
  })()`)
}

export async function captureReportPng(win, { scale = 2, tileHeight = 1536, maxPixels = 64000000 } = {}) {
  if (!Number.isInteger(scale) || scale < 1 || scale > 3 || !Number.isInteger(tileHeight) || tileHeight < 1) throw new Error('Invalid report image dimensions.')
  await waitForReportLayout(win)
  const size = await win.webContents.executeJavaScript(`(() => {
    const page = document.querySelector('.ql-report-page');
    if (!page) throw new Error('Report content is missing.');
    const bounds = page.getBoundingClientRect();
    return { x: Math.max(0, Math.floor(bounds.left)), y: Math.max(0, Math.floor(bounds.top)),
      width: Math.ceil(Math.max(bounds.width, page.scrollWidth)), height: Math.ceil(Math.max(bounds.height, page.scrollHeight)) };
  })()`)
  const width = size.width * scale
  const height = size.height * scale
  if (!width || !height || width * height > maxPixels) {
    throw new Error('This report is too large for one high-resolution PNG. Export it as PDF or split it into smaller reports.')
  }
  // Capture bounded tiles without resizing/reflowing the report or clipping its tail.
  const pixels = Buffer.alloc(width * height * 4)
  const debuggerApi = win.webContents.debugger
  debuggerApi.attach('1.3')
  try {
    const [viewportWidth, viewportHeight] = win.getContentSize()
    await debuggerApi.sendCommand('Emulation.setDeviceMetricsOverride', { width: viewportWidth, height: viewportHeight, deviceScaleFactor: 1, mobile: false })
    await waitForReportLayout(win)
    for (let y = 0; y < size.height; y += tileHeight) {
      const rows = Math.min(tileHeight, size.height - y)
      const { data } = await debuggerApi.sendCommand('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: true,
        clip: { x: size.x, y: size.y + y, width: size.width, height: rows, scale }
      })
      const tile = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const actual = tile.getSize()
      if (actual.width !== width || actual.height !== rows * scale) throw new Error(`Report capture returned ${actual.width}x${actual.height}; expected ${width}x${rows * scale}.`)
      tile.toBitmap().copy(pixels, y * scale * width * 4)
    }
    return nativeImage.createFromBitmap(pixels, { width, height, scaleFactor: 1 }).toPNG()
  } finally {
    try { await debuggerApi.sendCommand('Emulation.clearDeviceMetricsOverride') } finally { debuggerApi.detach() }
  }
}
