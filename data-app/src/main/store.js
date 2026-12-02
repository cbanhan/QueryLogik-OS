import { app } from 'electron'
import { join } from 'path'
import { readFile, writeFile, mkdir, unlink } from 'fs/promises'
import { normalizeCommandsStore } from './commands.mjs'
import { migrateModelChoicesToOpus5, migrateModelChoicesToSonnet5, removeLegacyProductLicenseState } from './storeMigrations.mjs'

let cache = null
let contextCache = null
let schemaPlansCache = null
let dirsEnsured = false
let migratedStore = false

function paths() {
  const dataDir = app.getPath('userData')
  return {
    store: join(dataDir, 'store.json'),
    connectionContexts: join(dataDir, 'connectionContexts.json'),
    schemaPlans: join(dataDir, 'schemaPlans.json'),
    sessions: join(dataDir, 'sessions'),
    sessionReports: join(dataDir, 'sessionReports'),
    sessionPins: join(dataDir, 'sessionPins')
  }
}

async function ensureDirs() {
  if (dirsEnsured) return
  await mkdir(paths().sessions, { recursive: true })
  await mkdir(paths().sessionReports, { recursive: true })
  await mkdir(paths().sessionPins, { recursive: true })
  dirsEnsured = true
}

function reportPath(sessionId) {
  return join(paths().sessionReports, `${sessionId}.json`)
}

function pinPath(sessionId) {
  return join(paths().sessionPins, `${sessionId}.json`)
}

function sessionPath(sessionId) {
  return join(paths().sessions, `${sessionId}.json`)
}

async function loadJsonArrayStrict(path, label) {
  await ensureDirs()
  try {
    const data = await readFile(path, 'utf8')
    const parsed = JSON.parse(data)
    if (!Array.isArray(parsed)) throw new Error(`${label} is not a list.`)
    return parsed
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    throw new Error(`Could not read ${label}: ${err?.message || 'Invalid data.'}`)
  }
}

function sanitizeConnectionString(connectionString) {
  if (!connectionString) return connectionString
  try {
    const url = new URL(connectionString)
    url.username = ''
    url.password = ''
    return url.toString()
  } catch {
    return undefined
  }
}

function migrateStore(data) {
  let changed = false
  const savedConnections = Array.isArray(data.savedConnections) ? data.savedConnections : []

  if (!data.savedSqls || typeof data.savedSqls !== 'object' || Array.isArray(data.savedSqls)) {
    data.savedSqls = {}
    changed = true
  }

  const normalizedCommands = normalizeCommandsStore(data.commands)
  if (!Object.prototype.hasOwnProperty.call(data, 'commands') || JSON.stringify(normalizedCommands) !== JSON.stringify(data.commands)) {
    data.commands = normalizedCommands
    changed = true
  }

  if (!data.onboarding || typeof data.onboarding !== 'object' || Array.isArray(data.onboarding)) {
    data.onboarding = {}
    changed = true
  }

  if (migrateModelChoicesToSonnet5(data)) {
    changed = true
  }

  if (migrateModelChoicesToOpus5(data)) {
    changed = true
  }

  if (removeLegacyProductLicenseState(data)) {
    changed = true
  }

  data.savedConnections = savedConnections.map(conn => {
    if (!conn) return conn
    let c = conn
    if (!c.type) { c = { ...c, type: 'postgres' }; changed = true }
    if (c.type === 'group') return c
    if (!c.connectionString) return c
    const sanitized = sanitizeConnectionString(c.connectionString)
    if (!sanitized) {
      const { connectionString: _drop, ...rest } = c
      changed = true
      return rest
    }
    if (sanitized === c.connectionString) return c
    changed = true
    return { ...c, connectionString: sanitized, connectionStringMode: true }
  })

  return { data, changed }
}

export async function loadConnectionContexts() {
  if (contextCache) return contextCache
  await ensureDirs()
  try {
    const data = await readFile(paths().connectionContexts, 'utf8')
    contextCache = JSON.parse(data)
  } catch {
    contextCache = {}
  }
  return contextCache
}

export async function saveConnectionContexts(data) {
  contextCache = data
  await ensureDirs()
  await writeFile(paths().connectionContexts, JSON.stringify(data, null, 2), 'utf8')
}

export async function loadSchemaPlans() {
  if (schemaPlansCache) return schemaPlansCache
  await ensureDirs()
  try {
    const data = await readFile(paths().schemaPlans, 'utf8')
    const parsed = JSON.parse(data)
    schemaPlansCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    schemaPlansCache = {}
  }
  return schemaPlansCache
}

export async function saveSchemaPlans(data) {
  schemaPlansCache = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  await ensureDirs()
  await writeFile(paths().schemaPlans, JSON.stringify(schemaPlansCache, null, 2), 'utf8')
}

export async function loadStore() {
  if (cache) return cache
  await ensureDirs()
  try {
    const data = await readFile(paths().store, 'utf8')
    cache = JSON.parse(data)
  } catch {
    cache = {
      sessions: [],
      apiKey: '',
      savedConnections: [],
      modelChoices: {},
      sqlDrafts: {},
      savedSqls: {},
      commands: {},
      onboarding: {},
      modelChoicesDefaultMigratedToSonnet5: true,
      modelChoicesMigratedToOpus5: true,
      productLicenseStateRemoved: true
    }
  }

  // One-time migration: move connectionContexts out of store.json into its own file
  if (cache.connectionContexts && Object.keys(cache.connectionContexts).length > 0) {
    const existing = await loadConnectionContexts()
    contextCache = { ...cache.connectionContexts, ...existing }
    await saveConnectionContexts(contextCache)
    const { connectionContexts: _dropped, ...rest } = cache
    cache = rest
    await writeFile(paths().store, JSON.stringify(cache, null, 2), 'utf8')
  }

  const migration = migrateStore(cache)
  cache = migration.data
  if (migration.changed && !migratedStore) {
    migratedStore = true
    await saveStore(cache)
  }
  return cache
}

export async function saveStore(data) {
  cache = data
  await ensureDirs()
  await writeFile(paths().store, JSON.stringify(data, null, 2), 'utf8')
}

export async function loadSessionMessages(sessionId) {
  await ensureDirs()
  const p = sessionPath(sessionId)
  try {
    const data = await readFile(p, 'utf8')
    return JSON.parse(data)
  } catch {
    return []
  }
}

export async function saveSessionMessages(sessionId, messages) {
  await ensureDirs()
  const p = sessionPath(sessionId)
  await writeFile(p, JSON.stringify(messages, null, 2), 'utf8')
}

export async function loadSessionMessagesStrict(sessionId) {
  return loadJsonArrayStrict(sessionPath(sessionId), 'session messages')
}

export async function loadSessionReportsStrict(sessionId) {
  return loadJsonArrayStrict(reportPath(sessionId), 'session reports')
}

export async function loadSessionPinsStrict(sessionId) {
  return loadJsonArrayStrict(pinPath(sessionId), 'session pins')
}

export async function deleteSessionMessages(sessionId) {
  await ensureDirs()
  try {
    await unlink(sessionPath(sessionId))
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
}

export async function loadSessionReports(sessionId) {
  await ensureDirs()
  try {
    const data = await readFile(reportPath(sessionId), 'utf8')
    const parsed = JSON.parse(data)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function saveSessionReports(sessionId, reports) {
  await ensureDirs()
  await writeFile(reportPath(sessionId), JSON.stringify(Array.isArray(reports) ? reports : [], null, 2), 'utf8')
}

export async function getSessionReport(sessionId, reportId) {
  const reports = await loadSessionReports(sessionId)
  return reports.find(report => report?.id === reportId) || null
}

export async function upsertSessionReport(sessionId, report) {
  const reports = await loadSessionReports(sessionId)
  const index = reports.findIndex(entry => entry?.id === report?.id)
  const nextReport = { ...report, sessionId }
  const next = index >= 0
    ? [...reports.slice(0, index), nextReport, ...reports.slice(index + 1)]
    : [...reports, nextReport]
  await saveSessionReports(sessionId, next)
  return nextReport
}

export async function deleteSessionReport(sessionId, reportId) {
  const reports = await loadSessionReports(sessionId)
  const next = reports.filter(report => report?.id !== reportId)
  if (next.length === reports.length) return { ok: false, reports }
  await saveSessionReports(sessionId, next)
  return { ok: true, reports: next }
}

export async function deleteSessionReports(sessionId) {
  await ensureDirs()
  try {
    await unlink(reportPath(sessionId))
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
}

export async function loadSessionPins(sessionId) {
  await ensureDirs()
  try {
    const data = await readFile(pinPath(sessionId), 'utf8')
    const parsed = JSON.parse(data)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function saveSessionPins(sessionId, pins) {
  await ensureDirs()
  await writeFile(pinPath(sessionId), JSON.stringify(Array.isArray(pins) ? pins : [], null, 2), 'utf8')
}

export async function deleteSessionPins(sessionId) {
  await ensureDirs()
  try {
    await unlink(pinPath(sessionId))
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
}
