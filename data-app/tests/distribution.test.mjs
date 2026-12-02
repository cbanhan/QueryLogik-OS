import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateDistribution, updateCapability } from '../src/shared/distribution.mjs'

const community = validateDistribution({ edition: 'community', name: 'QueryLogik Community', appId: 'com.querylogik.community', userData: 'querylogik-community', updateUrl: null, reportUrl: null })
const official = validateDistribution({ edition: 'official', name: 'QueryLogik', appId: 'com.querylogik.app', userData: 'querylogik', updateUrl: 'https://updates.example.com/', reportUrl: 'https://reports.example.com/' })
const source = readFileSync(new URL('../src/main/index.js', import.meta.url), 'utf8')
function functionBody(name, next) {
  const start = source.indexOf(`async function ${name}(`)
  assert.ok(start >= 0)
  const end = source.indexOf(next, start)
  assert.ok(end > start)
  return source.slice(start, end)
}

test('community and official identities cannot share local storage or packaging identity', () => {
  assert.notEqual(community.userData, official.userData)
  assert.notEqual(community.appId, official.appId)
  assert.equal(official.userData, 'querylogik')
  assert.throws(() => validateDistribution({ ...community, userData: official.userData }))
  assert.throws(() => validateDistribution({ ...community, updateUrl: official.updateUrl }))
  assert.throws(() => validateDistribution({ ...community, reportUrl: official.reportUrl }))
  assert.throws(() => validateDistribution({ ...community, edition: 'unknown' }))
})

test('only packaged official builds can install managed updates', () => {
  for (const packaged of [false, true]) assert.equal(updateCapability(community, packaged), false)
  assert.equal(updateCapability(official, false), false)
  assert.equal(updateCapability(official, true), true)
})

test('community manual/startup checks and install paths return before network or updater use', async () => {
  let state
  const check = new Function('distribution', 'setUpdateState', 'getPublicUpdateState', functionBody('checkForAvailableUpdate', 'async function previewUpdateBanner') + '; return checkForAvailableUpdate')(
    community, value => { state = value }, () => state
  )
  assert.equal((await check()).status, 'disabled')
  const install = new Function('distribution', 'updateCapability', 'app', functionBody('downloadAndInstallUpdate', '// Active DB client.') + '; return downloadAndInstallUpdate')(
    community, updateCapability, { isPackaged: true }
  )
  assert.equal((await install()).ok, false)
  // Network globals intentionally absent: reaching one would throw.
  const fetchVersion = new Function('distribution', functionBody('fetchLatestAvailableVersion', 'async function checkForAvailableUpdate') + '; return fetchLatestAvailableVersion')(community)
  await assert.rejects(fetchVersion(), /manual/)
})

test('community report IPC cannot send, even when invoked outside the hidden renderer UI', async () => {
  const start = source.indexOf("ipcMain.handle('app:sendErrorReport'")
  const end = source.indexOf("ipcMain.handle('app:resizeForRecording'", start)
  let handler
  new Function('distribution', 'ipcMain', source.slice(start, end))(community, { handle: (_, fn) => { handler = fn } })
  assert.equal((await handler(null, { message: 'synthetic report' })).ok, false)
})

test('community startup does not initialize updater listeners', () => {
  const start = source.indexOf('  if (distribution.managedServices) {\n    autoUpdater.autoDownload')
  const end = source.indexOf('  createWindow()', start)
  assert.ok(start >= 0 && end > start)
  new Function('distribution', source.slice(start, end))(community)
})
