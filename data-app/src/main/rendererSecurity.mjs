import { pathToFileURL } from 'node:url'

export function rendererEntry(file, packaged, env) {
  if (packaged || env.NODE_ENV !== 'development') return pathToFileURL(file).href
  const url = new URL(env.ELECTRON_RENDERER_URL || 'http://localhost:5173')
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The development renderer must use a local server.')
  }
  return url.href
}

// Only the registered application window can invoke native operations. A local
// URL alone cannot distinguish it from a preview frame or an export window.
export function createRendererSecurity(nativeIpc, entry) {
  const renderers = new WeakSet()
  const isEntry = url => url === entry || url?.startsWith(entry + '#')
  const isTrusted = (sender, frame) => renderers.has(sender) && !sender.isDestroyed() &&
    frame != null && frame === sender.mainFrame && isEntry(frame.url)

  const ipcMain = {
    handle(channel, listener) {
      nativeIpc.handle(channel, (event, ...args) => {
        if (!isTrusted(event.sender, event.senderFrame)) throw new Error('Untrusted application window.')
        return listener(event, ...args)
      })
    }
  }

  function protect(contents) {
    renderers.add(contents)
    contents.once('destroyed', () => renderers.delete(contents))
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-attach-webview', event => event.preventDefault())
    contents.on('will-redirect', event => event.preventDefault())
    contents.on('will-frame-navigate', event => {
      // Static report and rich response previews use sandboxed srcdoc frames.
      if (event.isMainFrame ? isEntry(event.url) : ['about:srcdoc', 'about:blank'].includes(event.url)) return
      event.preventDefault()
    })
  }

  function restrictPermissions(session) {
    // Copy SQL, results and reports without granting clipboard read access.
    const canWrite = (contents, permission) => permission === 'clipboard-sanitized-write' &&
      renderers.has(contents) && !contents.isDestroyed() && isEntry(contents.mainFrame.url)
    session.setPermissionCheckHandler(canWrite)
    session.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(details.isMainFrame === true && canWrite(contents, permission))
    })
  }

  return { ipcMain, protect, restrictPermissions }
}
