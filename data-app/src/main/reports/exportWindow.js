import { BrowserWindow } from 'electron'
import { waitForReportLayout } from './capture.mjs'

export async function renderReportInHiddenWindow(html, { width = 1040, height = 900 } = {}) {
  const win = new BrowserWindow({
    show: false,
    // Export dimensions describe the page, not the native window plus title bar.
    useContentSize: true,
    width,
    height,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  try {
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
    await win.loadURL(dataUrl)
    await waitForReportLayout(win)
    return win
  } catch (err) {
    win.destroy()
    throw err
  }
}
