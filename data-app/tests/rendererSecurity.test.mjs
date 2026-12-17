import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createRendererSecurity, rendererEntry } from '../src/main/rendererSecurity.mjs'

const file = resolve('QueryLogik Community #1/renderer/index.html')
const entry = pathToFileURL(file).href

function fixture() {
  const handlers = new Map()
  const security = createRendererSecurity({ handle: (key, fn) => handlers.set(key, fn) }, entry)
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url: entry },
    isDestroyed: () => false,
    setWindowOpenHandler(fn) { this.openWindow = fn }
  })
  security.protect(contents)
  return { handlers, contents, ...security }
}

test('packaged builds always load the bundled entry and dev servers must be local', () => {
  const env = { NODE_ENV: 'development', ELECTRON_RENDERER_URL: 'http://127.0.0.1:5174' }
  assert.equal(rendererEntry(file, true, env), entry)
  assert.equal(rendererEntry(file, false, {}), entry)
  assert.equal(rendererEntry(file, false, env), env.ELECTRON_RENDERER_URL + '/')
  for (const url of ['https://example.com', 'http://localhost.example.com', 'http://localhost/doc']) {
    assert.throws(() => rendererEntry(file, false, { ...env, ELECTRON_RENDERER_URL: url }))
  }
})

test('native operations require the registered main frame and its exact entry URL', () => {
  const { handlers, contents, ipcMain } = fixture()
  let calls = 0
  ipcMain.handle('test', (_, arg) => { calls++; return arg })
  const invoke = (sender, senderFrame) => handlers.get('test')({ sender, senderFrame }, 42)
  const main = contents.mainFrame
  assert.equal(invoke(contents, main), 42)
  main.url = entry + '#heading'
  assert.equal(invoke(contents, main), 42)
  assert.throws(() => invoke({ mainFrame: main }, main))
  assert.throws(() => invoke(contents, { url: entry }))
  assert.throws(() => invoke(contents, null))
  for (const url of [entry + '.bak', 'about:srcdoc', 'https://example.com/']) {
    main.url = url
    assert.throws(() => invoke(contents, main))
  }
  main.url = entry
  contents.emit('destroyed')
  assert.throws(() => invoke(contents, main))
  assert.equal(calls, 2)
})

test('only the application entry and inline preview frames can navigate', () => {
  const { contents } = fixture()
  const blocked = (name, url, isMainFrame = true) => {
    let prevented = false
    contents.emit(name, { url, isMainFrame, preventDefault() { prevented = true } })
    return prevented
  }
  assert.equal(blocked('will-frame-navigate', entry), false)
  assert.equal(blocked('will-frame-navigate', 'about:srcdoc', false), false)
  assert.equal(blocked('will-frame-navigate', 'about:srcdoc'), true)
  assert.equal(blocked('will-frame-navigate', entry, false), true)
  assert.equal(blocked('will-frame-navigate', 'https://example.com/'), true)
  assert.equal(blocked('will-frame-navigate', 'https://example.com/', false), true)
  assert.equal(blocked('will-redirect', entry), true)
  assert.equal(blocked('will-attach-webview'), true)
  assert.deepEqual(contents.openWindow(), { action: 'deny' })
})

test('the registered renderer may copy text but cannot request unrelated permissions', () => {
  const { contents, restrictPermissions } = fixture()
  let check, request
  restrictPermissions({
    setPermissionCheckHandler(fn) { check = fn },
    setPermissionRequestHandler(fn) { request = fn }
  })
  for (const permission of ['clipboard-read', 'openExternal', 'media', 'clipboard-sanitized-write']) {
    const expected = permission === 'clipboard-sanitized-write'
    assert.equal(check(contents, permission), expected)
    assert.equal(check(null, permission), false)
    for (const isMainFrame of [true, false]) {
      let allowed
      request(contents, permission, value => { allowed = value }, { isMainFrame })
      assert.equal(allowed, expected && isMainFrame)
    }
  }
})
