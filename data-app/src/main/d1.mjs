// D1 secrets use the existing encrypted password field; never expose raw fetch errors.
export function validateD1Credentials({ accountId, databaseId, password } = {}) {
  if (typeof accountId !== 'string' || !/^[a-f0-9]{32}$/i.test(accountId)) throw new Error('Enter a valid Cloudflare Account ID (32 hexadecimal characters).')
  if (typeof databaseId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(databaseId)) throw new Error('Enter a valid D1 Database ID (UUID).')
  if (typeof password !== 'string' || !password.trim() || /[\r\n]/.test(password)) throw new Error('Enter your Cloudflare API token.')
}

export async function connectToD1(credentials, fetchImpl = fetch) {
  validateD1Credentials(credentials)
  const { accountId, databaseId, password } = credentials
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/raw`
  const pending = new Set()
  let closed = false
  const client = {
    _dbType: 'd1',
    cancel() { for (const controller of pending) controller.abort() },
    close() { closed = true; this.cancel() },
    async execute(sql, params = []) {
      if (closed) throw new Error('D1 connection is closed.')
      const controller = new AbortController()
      pending.add(controller)
      const timer = setTimeout(() => controller.abort(), 30000)
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sql, params })
        })
        if (response.status === 401 || response.status === 403) throw new Error('D1 authentication failed. Check the API token and its D1 permissions for this account.')
        if (response.status === 404) throw new Error('D1 database not found. Check the Account ID and Database ID.')
        if (response.status === 429) throw new Error('Cloudflare rate limit reached. Wait before trying again.')
        const body = await response.json()
        if (!response.ok || body.success !== true || !Array.isArray(body.result) || !body.result.length || body.result.some(result => result.success !== true)) {
          const detail = String(body.errors?.[0]?.message || body.result?.find(r => r.error)?.error || 'Query failed.').split(password).join('[REDACTED]').slice(0, 500)
          throw new Error(`D1: ${detail}`)
        }
        const result = body.result.at(-1)
        const { columns, rows } = result.results || {}
        if (!Array.isArray(columns) || !Array.isArray(rows) || !columns.every(c => typeof c === 'string') || !rows.every(r => Array.isArray(r) && r.length === columns.length)) throw new Error('D1 returned an invalid query result.')
        return { columns, rows, rowCount: columns.length ? rows.length : (result.meta?.changes || 0) }
      } catch (error) {
        if (controller.signal.aborted) throw new Error('D1 request stopped or timed out. Remote execution may still complete; check the database before retrying a write.')
        if (/^(D1|Cloudflare rate limit)/.test(error.message)) throw error
        throw new Error('D1 request failed. Check your network connection. Remote execution may have completed; check before retrying a write.')
      } finally { clearTimeout(timer); pending.delete(controller) }
    },
    // Shared SQLite metadata readers consume row objects through this small adapter.
    prepare(sql) {
      return { all: async (...params) => {
        const result = await this.execute(sql, params)
        return result.rows.map(row => Object.fromEntries(result.columns.map((name, index) => [name, row[index]])))
      } }
    }
  }
  await client.execute('SELECT 1')
  return client
}
