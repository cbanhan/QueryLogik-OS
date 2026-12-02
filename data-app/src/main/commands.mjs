import {
  COMMAND_DESCRIPTION_MAX_LENGTH,
  COMMAND_NAME_MAX_LENGTH,
  COMMAND_PROMPT_MAX_LENGTH
} from '../shared/commandLimits.mjs'

export {
  COMMAND_DESCRIPTION_MAX_LENGTH,
  COMMAND_NAME_MAX_LENGTH,
  COMMAND_PROMPT_MAX_LENGTH
} from '../shared/commandLimits.mjs'

const COMMAND_NAME_RE = /^[a-z0-9_-]+$/
const RELATIONAL_CONNECTION_TYPES = new Set(['postgres', 'redshift', 'mysql', 'sqlite', 'd1'])

export const COMMAND_EXPORT_FORMAT = 'querylogik-commands'
export const COMMAND_EXPORT_VERSION = 1
export const COMMAND_IMPORT_MAX_RECORDS = 250
export const COMMAND_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024

export function normalizeCommandName(value) {
  return String(value || '').trim().replace(/^\/+/, '').toLowerCase()
}

export function validateCommandFields(input = {}, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Command input must be an object.' }
  }

  const allowed = new Set(['name', 'description', 'prompt'])
  const keys = Object.keys(input)
  if (keys.some(key => !allowed.has(key))) {
    return { ok: false, error: 'Command input contains unsupported fields.' }
  }
  if (partial && keys.length === 0) return { ok: false, error: 'At least one command field is required.' }

  const value = {}
  if (!partial || Object.prototype.hasOwnProperty.call(input, 'name')) {
    const name = normalizeCommandName(input.name)
    if (!name || name.length > COMMAND_NAME_MAX_LENGTH || !COMMAND_NAME_RE.test(name)) {
      return { ok: false, error: `Command names must be 1-${COMMAND_NAME_MAX_LENGTH} characters using only letters, numbers, _ or -.` }
    }
    value.name = name
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, 'description')) {
    const description = String(input.description || '').trim()
    if (description.length > COMMAND_DESCRIPTION_MAX_LENGTH) {
      return { ok: false, error: `Descriptions must be ${COMMAND_DESCRIPTION_MAX_LENGTH} characters or fewer.` }
    }
    value.description = description
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, 'prompt')) {
    const prompt = String(input.prompt ?? '')
    if (!prompt.trim()) return { ok: false, error: 'Prompt is required.' }
    if (prompt.length > COMMAND_PROMPT_MAX_LENGTH) {
      return { ok: false, error: `Prompts must be ${COMMAND_PROMPT_MAX_LENGTH.toLocaleString()} characters or fewer.` }
    }
    value.prompt = prompt
  }
  return { ok: true, value }
}

export function commandScopeRecord(store, scopeKey) {
  if (typeof scopeKey !== 'string') return null
  const match = /^(connection|group):([^:]+)$/.exec(scopeKey)
  if (!match) return null
  const [, kind, id] = match
  const record = (store?.savedConnections || []).find(connection => connection?.id === id)
  if (!record) return null
  if (kind === 'group') return record.type === 'group' ? record : null
  const type = record.type || 'postgres'
  return record.type !== 'group' && RELATIONAL_CONNECTION_TYPES.has(type) ? record : null
}

export function removedCommandScopeKeys(previousConnections = [], nextConnections = []) {
  const nextIds = new Set(nextConnections.map(connection => connection?.id))
  return previousConnections
    .filter(connection => connection?.id && !nextIds.has(connection.id))
    .map(connection => `${connection.type === 'group' ? 'group' : 'connection'}:${connection.id}`)
}

export function sortCommands(commands = []) {
  return [...commands].sort((a, b) => {
    const updated = String(b?.updatedAt || b?.createdAt || '').localeCompare(String(a?.updatedAt || a?.createdAt || ''))
    return updated || String(a?.name || '').localeCompare(String(b?.name || ''))
  })
}

export function createCommandExportDocument(commands = []) {
  return {
    format: COMMAND_EXPORT_FORMAT,
    version: COMMAND_EXPORT_VERSION,
    commands: commands.map(command => ({
      name: command.name,
      description: command.description || '',
      prompt: command.prompt
    }))
  }
}

export function previewCommandImport(document, existingCommands = []) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return { ok: false, error: 'This is not a valid QueryLogik Commands file.' }
  }
  const allowedDocumentFields = new Set(['format', 'version', 'commands'])
  if (Object.keys(document).some(key => !allowedDocumentFields.has(key))) {
    return { ok: false, error: 'The Commands file contains unsupported fields.' }
  }
  if (document.format !== COMMAND_EXPORT_FORMAT || document.version !== COMMAND_EXPORT_VERSION) {
    return { ok: false, error: 'This Commands file format or version is not supported.' }
  }
  if (!Array.isArray(document.commands)) {
    return { ok: false, error: 'The Commands file does not contain a command list.' }
  }
  if (document.commands.length === 0) {
    return { ok: false, error: 'The Commands file is empty.' }
  }
  if (document.commands.length > COMMAND_IMPORT_MAX_RECORDS) {
    return { ok: false, error: `A Commands file can contain at most ${COMMAND_IMPORT_MAX_RECORDS} commands.` }
  }

  const seenNames = new Set(existingCommands.map(command => normalizeCommandName(command?.name)))
  const items = document.commands.map((command, index) => {
    const validation = validateCommandFields(command)
    if (!validation.ok) {
      const rawName = normalizeCommandName(command?.name)
      return {
        index,
        name: rawName || `Command ${index + 1}`,
        status: 'skipped',
        reason: validation.error
      }
    }
    const value = validation.value
    if (seenNames.has(value.name)) {
      return {
        index,
        name: value.name,
        command: value,
        status: 'skipped',
        reason: `/${value.name} already exists — cannot upload.`
      }
    }
    seenNames.add(value.name)
    return { index, name: value.name, command: value, status: 'ready', reason: '' }
  })

  return {
    ok: true,
    items,
    readyCount: items.filter(item => item.status === 'ready').length,
    skippedCount: items.filter(item => item.status === 'skipped').length
  }
}

export function normalizeCommandsStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const normalized = {}
  for (const [scopeKey, list] of Object.entries(raw)) {
    if (!/^(connection|group):[^:]+$/.test(scopeKey) || !Array.isArray(list)) continue
    const seenNames = new Set()
    const records = []
    for (const record of list) {
      if (!record || typeof record !== 'object' || Array.isArray(record) || !String(record.id || '').trim()) continue
      const fields = validateCommandFields({ name: record.name, description: record.description, prompt: record.prompt })
      if (!fields.ok || seenNames.has(fields.value.name)) continue
      seenNames.add(fields.value.name)
      const createdAt = Number.isFinite(Date.parse(record.createdAt)) ? record.createdAt : new Date(0).toISOString()
      const updatedAt = Number.isFinite(Date.parse(record.updatedAt)) ? record.updatedAt : createdAt
      records.push({ id: String(record.id), ...fields.value, createdAt, updatedAt })
    }
    if (records.length > 0) normalized[scopeKey] = sortCommands(records)
  }
  return normalized
}
