// Run after a community build: ELECTRON_RUN_AS_NODE= electron scripts/test-community-smoke.cjs
// Uses a temporary appData directory; never opens an existing user's profile.
const { app, BrowserWindow, session } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const config = JSON.parse(readFileSync(join(__dirname, '../distribution.json')))
assert.equal(config.edition, 'community', 'Smoke test requires an exported community tree')
const temp = mkdtempSync(join(tmpdir(), 'querylogik-community-smoke-'))
app.setPath('appData', temp)
process.env.QUERYLOGIK_EDITION = 'official' // Runtime overrides must have no effect.
let networkCalls = 0
// No real credentials or network connections are needed by this smoke test.
globalThis.fetch = async () => { networkCalls++; throw new Error('Unexpected network request in smoke test') }
const timer = setTimeout(() => { console.error('Community smoke test timed out'); app.exit(1) }, 30000)
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, callback) => { networkCalls++; callback({ cancel: true }) })
})
app.on('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    try {
      const result = await window.webContents.executeJavaScript(`(async () => {
        const initial = await window.api.getUpdateStatus();
        const checked = await window.api.checkForUpdates();
        const installed = await window.api.installUpdate();
        const reported = await window.api.sendErrorReport({ message: 'Synthetic smoke test' });
        const credentials = { dbType: 'sqlite', filePath: ${JSON.stringify(join(temp, 'synthetic.sqlite'))} };
        const tested = await window.api.dbTest(credentials);
        const connected = await window.api.dbConnect(credentials);
        const query = await window.api.dbQuery('SELECT 42 AS answer');
        await window.api.dbDisconnect();
        return { initial, checked, installed, reported, tested, connected, query };
      })()`)
      assert.equal(result.initial.edition, 'community')
      assert.equal(result.initial.canCheckForUpdates, false)
      assert.equal(result.initial.canInstallUpdates, false)
      assert.equal(result.checked.status, 'disabled')
      assert.equal(result.installed.ok, false)
      assert.equal(result.reported.ok, false)
      assert.equal(result.tested.ok, true)
      assert.equal(result.connected.ok, true)
      assert.equal(result.query.ok, true)
      assert.equal(result.query.rows[0][0], 42)
      assert.equal(app.getName(), 'QueryLogik Community')
      assert.equal(app.getPath('userData'), join(temp, 'querylogik-community'))
      assert.equal(networkCalls, 0)
      // Wait for React's asynchronous startup state, without a fixed UI sleep.
      await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const deadline = Date.now() + 5000;
        function check() {
          if (document.body.innerText.includes('Community · manual updates')) return resolve(true);
          if (Date.now() > deadline) return reject(new Error('Community label did not render'));
          requestAnimationFrame(check);
        }
        check();
      })`)
      await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      writeFileSync(join(temp, 'home.png'), (await window.webContents.capturePage()).toPNG())
      console.log('Community smoke passed: preload/UI, SQLite test/connect/query, isolated storage, no managed network traffic, runtime override ignored.')
      console.log(`Smoke screenshot: ${join(temp, 'home.png')}`)
      clearTimeout(timer)
      app.exit(0)
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1) }
  })
})
require('../out/main/index.js')
