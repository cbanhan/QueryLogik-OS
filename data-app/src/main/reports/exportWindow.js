import { BrowserWindow, session } from 'electron'
import { waitForReportLayout } from './capture.mjs'

let exportSession
function getExportSession() {
  if (exportSession) return exportSession
  // The document and its embedded assets are data URLs. Keep export policies
  // separate from the UI and never share cookies or grant permissions.
  const isolated = session.fromPartition('local-exports', { cache: false })
  isolated.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !url.startsWith('data:') }))
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolated.on('will-download', event => event.preventDefault())
  exportSession = isolated
  return isolated
}

export async function renderReportInHiddenWindow(html, { width = 1040, height = 900 } = {}) {
  const win = new BrowserWindow({
    show: false,
    // Export dimensions describe the page, not the native window plus title bar.
    useContentSize: true,
    width,
    height,
    webPreferences: {
      session: getExportSession(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-frame-navigate', event => event.preventDefault())
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
    await win.loadURL(dataUrl)
    await waitForReportLayout(win)
    return win
  } catch (err) {
    win.destroy()
    throw err
  }
}
