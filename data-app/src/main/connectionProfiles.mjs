import { connectionUrlFields } from '../shared/connectionSecurity.mjs'
import { validateD1Credentials } from './d1.mjs'
import { validateCommandFields } from './commands.mjs'
import { parseDataMd } from '../shared/dataMd.js'

export const PROFILE_MAX_BYTES = 8 * 1024 * 1024

export function normalizeProfileExtras(value = {}, type) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid profile extras.')
  const extras = {}
  if (value.rules !== undefined) {
    if (typeof value.rules !== 'string' || value.rules.length > 1000000) throw new Error('Invalid profile Data Rules.')
    extras.rules = parseDataMd(value.rules).context
  }
  if (value.commands !== undefined) {
    if (type === 'redis' || !Array.isArray(value.commands) || value.commands.length > 250) throw new Error('Invalid profile Commands.')
    const names = new Set()
    extras.commands = value.commands.map(command => {
      const result = validateCommandFields(command)
      if (!result.ok || names.has(result.value.name)) throw new Error('Invalid or duplicate profile Command.')
      names.add(result.value.name)
      return result.value
    })
  }
  return extras
}
const protocols = {
  d1: [],
  postgres: ['postgres:', 'postgresql:'],
  redshift: ['redshift:'],
  mysql: ['mysql:'],
  redis: ['redis:', 'rediss:']
}

// Explicitly select portable fields; never import local IDs or encrypted blobs.
export function normalizeConnectionProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(protocols, value.type)) {
    throw new Error('Unsupported connection profile type.')
  }
  if (value.type === 'd1') {
    validateD1Credentials(value)
    if (typeof value.name !== 'string' || value.name.length > 16000) throw new Error('Invalid connection name.')
    return { type: 'd1', name: value.name, accountId: value.accountId, databaseId: value.databaseId, password: value.password }
  }
  const connection = { type: value.type }
  for (const field of ['name', 'host', 'database', 'user', 'password', 'connectionString']) {
    const text = value[field] ?? ''
    if (typeof text !== 'string' || text.length > 16000 || text.includes('\0')) {
      throw new Error('Invalid connection profile fields.')
    }
    connection[field] = text
  }
  const port = String(value.port ?? '')
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Invalid connection profile port.')
  }
  connection.port = port
  for (const field of ['ssl', 'sslVerify', 'connectionStringMode']) {
    if (value[field] !== undefined && typeof value[field] !== 'boolean') throw new Error('Invalid connection profile settings.')
    connection[field] = value[field] ?? false
  }
  if (!connection.host.trim()) throw new Error('Connection profile requires a host.')
  if (connection.connectionString) {
    let url
    try { url = new URL(connection.connectionString) } catch { throw new Error('Invalid profile connection string.') }
    if (!protocols[connection.type].includes(url.protocol)) throw new Error('Profile connection string does not match its database type.')
    // Credentials have their own fields, matching the saved-connection contract.
    const fields = connectionUrlFields(connection.connectionString)
    connection.user ||= fields.user
    connection.password ||= fields.password
    connection.connectionString = fields.connectionString
  }
  if (connection.connectionStringMode && !connection.connectionString) throw new Error('Connection profile requires a connection string.')
  return connection
}

export function createConnectionProfile(connection, extras = {}) {
  return { ...normalizeProfileExtras(extras, connection.type), format: 'querylogik-connection', version: 1, connection: normalizeConnectionProfile(connection) }
}

export function parseConnectionProfile(text) {
  if (Buffer.byteLength(text, 'utf8') > PROFILE_MAX_BYTES) throw new Error('Connection profile is too large (maximum 8 MB).')
  let document
  try { document = JSON.parse(text) } catch { throw new Error('Connection profile is not valid JSON.') }
  if (document?.format !== 'querylogik-connection' || document.version !== 1) throw new Error('Unsupported connection profile format or version.')
  const connection = normalizeConnectionProfile(document.connection)
  const extras = normalizeProfileExtras(document, connection.type)
  return { ...connection, ...(Object.keys(extras).length ? { profileExtras: extras } : {}) }
}
