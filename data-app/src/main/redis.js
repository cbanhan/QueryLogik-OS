import Redis from 'ioredis'

const MAX_SCAN_KEYS = 1000
const DEFAULT_SCAN_COUNT = 200
const MAX_STRING_CHARS = 12000
const MAX_COLLECTION_ITEMS = 100

function parseRedisDb(value) {
  const num = Number.parseInt(value, 10)
  return Number.isFinite(num) && num >= 0 ? num : 0
}

function truncateString(value, maxChars = MAX_STRING_CHARS) {
  const text = value == null ? '' : String(value)
  if (text.length <= maxChars) return { value: text, truncated: false, originalLength: text.length }
  return { value: `${text.slice(0, maxChars)}...`, truncated: true, originalLength: text.length }
}

function sanitizePattern(pattern) {
  const text = String(pattern || '*').trim()
  return text || '*'
}

function redisConfigFromCredentials(credentials = {}) {
  if (credentials.connectionString) {
    return credentials.connectionString
  }

  const username = String(credentials.user || credentials.username || '').trim()
  return {
    host: credentials.host || 'localhost',
    port: Number.parseInt(credentials.port, 10) || 6379,
    username: username || undefined,
    password: credentials.password || undefined,
    db: parseRedisDb(credentials.database),
    tls: credentials.ssl ? {} : undefined,
    connectTimeout: 10000,
    lazyConnect: true,
    maxRetriesPerRequest: 1
  }
}

export async function connectToRedis(credentials = {}) {
  const config = redisConfigFromCredentials(credentials)
  const client = typeof config === 'string'
    ? new Redis(config, { connectTimeout: 10000, maxRetriesPerRequest: 1 })
    : new Redis(config)
  client._dbType = 'redis'
  client._querylogikRedisDb = parseRedisDb(credentials.database)
  await client.ping()
  return client
}

export async function disconnectFromRedis(client) {
  try {
    await client.quit()
  } catch {
    try { client.disconnect() } catch {}
  }
}

export async function getRedisKeyspace(client) {
  const dbSize = await client.dbsize()
  let keyspace = ''
  try {
    keyspace = await client.info('keyspace')
  } catch {
    keyspace = ''
  }

  const lines = String(keyspace || '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))

  const summary = lines.length ? lines.join(', ') : `db${client._querylogikRedisDb || 0}:keys=${dbSize}`
  return [
    `Redis keyspace summary: ${summary}`,
    `Current database contains approximately ${dbSize} key${dbSize === 1 ? '' : 's'}.`,
    'Use scan_redis_keys to discover key patterns and get_redis_key to inspect bounded key previews.',
    'Supported value types: string, hash, list, set, zset.'
  ].join('\n')
}

export async function scanRedisKeys(client, pattern = '*', count = DEFAULT_SCAN_COUNT) {
  const match = sanitizePattern(pattern)
  const scanCount = Math.max(10, Math.min(Number.parseInt(count, 10) || DEFAULT_SCAN_COUNT, 500))
  let cursor = '0'
  const keys = []

  do {
    const result = await client.scan(cursor, 'MATCH', match, 'COUNT', scanCount)
    cursor = result?.[0] || '0'
    const batch = Array.isArray(result?.[1]) ? result[1] : []
    for (const key of batch) {
      keys.push(String(key))
      if (keys.length >= MAX_SCAN_KEYS) break
    }
  } while (cursor !== '0' && keys.length < MAX_SCAN_KEYS)

  return {
    pattern: match,
    keys,
    count: keys.length,
    truncated: cursor !== '0'
  }
}

async function ttlMetadata(client, key) {
  const [type, ttl] = await Promise.all([
    client.type(key),
    client.ttl(key).catch(() => -2)
  ])
  return { type, ttl }
}

export async function getRedisKeyValue(client, key) {
  const redisKey = String(key || '').trim()
  if (!redisKey) throw new Error('Redis key is required.')

  const { type, ttl } = await ttlMetadata(client, redisKey)
  if (type === 'none') return { key: redisKey, type, ttl, exists: false, value: null }

  if (type === 'string') {
    const raw = await client.get(redisKey)
    const truncated = truncateString(raw)
    return { key: redisKey, type, ttl, exists: true, value: truncated.value, truncated: truncated.truncated, originalLength: truncated.originalLength }
  }

  if (type === 'hash') {
    const [length, entries] = await Promise.all([
      client.hlen(redisKey),
      client.hscan(redisKey, 0, 'COUNT', MAX_COLLECTION_ITEMS)
    ])
    const flat = Array.isArray(entries?.[1]) ? entries[1] : []
    const value = []
    for (let i = 0; i < flat.length && value.length < MAX_COLLECTION_ITEMS; i += 2) {
      value.push({ field: flat[i], value: flat[i + 1] })
    }
    return { key: redisKey, type, ttl, exists: true, value, length, truncated: length > value.length }
  }

  if (type === 'list') {
    const length = await client.llen(redisKey)
    const value = await client.lrange(redisKey, 0, MAX_COLLECTION_ITEMS - 1)
    return { key: redisKey, type, ttl, exists: true, value, length, truncated: length > value.length }
  }

  if (type === 'set') {
    const length = await client.scard(redisKey)
    const value = await client.sscan(redisKey, 0, 'COUNT', MAX_COLLECTION_ITEMS).then(result => result?.[1] || [])
    return { key: redisKey, type, ttl, exists: true, value, length, truncated: length > value.length }
  }

  if (type === 'zset') {
    const length = await client.zcard(redisKey)
    const flat = await client.zrange(redisKey, 0, MAX_COLLECTION_ITEMS - 1, 'WITHSCORES')
    const value = []
    for (let i = 0; i < flat.length; i += 2) {
      value.push({ member: flat[i], score: Number(flat[i + 1]) })
    }
    return { key: redisKey, type, ttl, exists: true, value, length, truncated: length > value.length }
  }

  return { key: redisKey, type, ttl, exists: true, value: `(Preview unavailable for Redis type ${type})` }
}
