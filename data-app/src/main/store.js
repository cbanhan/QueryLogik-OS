import { app, safeStorage } from 'electron'
import { hasPlaintextSecrets, migratePlaintextSecrets } from './credentialStorage.mjs'
import { connectionUrlFields } from '../shared/connectionSecurity.mjs'
import { join } from 'path'
import { readFile, writeFile, mkdir, unlink, chmod } from 'fs/promises'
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
  const { sessions, sessionReports, sessionPins } = paths()
  for (const dir of [app.getPath('userData'), sessions, sessionReports, sessionPins]) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700)
  }
  dirsEnsured = true
}

function sessionFilename(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId || /[\\/\0]/.test(sessionId)) {
    throw new Error('Invalid session ID.')
  }
  return `${sessionId}.json`
}

function reportPath(sessionId) {
  return join(paths().sessionReports, sessionFilename(sessionId))
}

function pinPath(sessionId) {
  return join(paths().sessionPins, sessionFilename(sessionId))
}

function sessionPath(sessionId) {
  return join(paths().sessions, sessionFilename(sessionId))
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
    let fields
    try {
      fields = connectionUrlFields(c.connectionString)
    } catch {
      const { connectionString: _drop, ...rest } = c
      changed = true
      return rest
    }
    const sanitized = fields.connectionString
    if (sanitized === c.connectionString) return c
    if (fields.password && !c.passwordEncrypted && !c.password) c.password = fields.password
    if (fields.user && !c.user) c.user = fields.user
    changed = true
    return { ...c, connectionString: sanitized, connectionStringMode: true }
  })

  if (migratePlaintextSecrets(data, safeStorage)) changed = true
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
  await writeFile(paths().connectionContexts, JSON.stringify(data, null, 2), { mode: 0o600 })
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
  await writeFile(paths().schemaPlans, JSON.stringify(schemaPlansCache, null, 2), { mode: 0o600 })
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

  let movedContexts = false
  // One-time migration: move connectionContexts out of store.json into its own file
  if (cache.connectionContexts && Object.keys(cache.connectionContexts).length > 0) {
    const existing = await loadConnectionContexts()
    contextCache = { ...cache.connectionContexts, ...existing }
    await saveConnectionContexts(contextCache)
    const { connectionContexts: _dropped, ...rest } = cache
    cache = rest
    movedContexts = true
  }

  const migration = migrateStore(cache)
  cache = migration.data
  if ((movedContexts || migration.changed) && !migratedStore && !hasPlaintextSecrets(cache)) {
    migratedStore = true
    await saveStore(cache)
  }
  return cache
}

export async function saveStore(data) {
  if (hasPlaintextSecrets(data)) {
    migratePlaintextSecrets(data, safeStorage)
    if (hasPlaintextSecrets(data)) throw new Error('Unlock your keychain before saving changes to legacy credentials.')
  }
  cache = data
  await ensureDirs()
  await writeFile(paths().store, JSON.stringify(data, null, 2), { mode: 0o600 })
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
  await writeFile(p, JSON.stringify(messages, null, 2), { mode: 0o600 })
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
  await writeFile(reportPath(sessionId), JSON.stringify(Array.isArray(reports) ? reports : [], null, 2), { mode: 0o600 })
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
  await writeFile(pinPath(sessionId), JSON.stringify(Array.isArray(pins) ? pins : [], null, 2), { mode: 0o600 })
}

export async function deleteSessionPins(sessionId) {
  await ensureDirs()
  try {
    await unlink(pinPath(sessionId))
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
}
