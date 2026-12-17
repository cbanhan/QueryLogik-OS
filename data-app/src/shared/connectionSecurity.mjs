// Drivers accept credentials both in URL authority and query parameters.
// Keep a single copy in the separately protected password field.
export function connectionUrlFields(raw) {
  const url = new URL(raw)
  const password = url.searchParams.get('password') || decodeURIComponent(url.password)
  const user = url.searchParams.get('user') || decodeURIComponent(url.username)
  url.username = ''
  url.password = ''
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (/^(user|username|password|pass|pwd|token|access_token|api_key)$/i.test(key)) url.searchParams.delete(key)
  }
  return { user, password, connectionString: url.toString() }
}

const VERIFY_MODES = new Set(['verify-full', 'verify-ca', 'verify_identity', 'verify_ca'])

export function connectionTls(url, type) {
  if (type === 'redis') return { ssl: url.protocol === 'rediss:', sslVerify: true }
  const mode = url.searchParams.get('sslmode')?.toLowerCase()
  const flag = url.searchParams.get('ssl')?.toLowerCase()
  const verify = VERIFY_MODES.has(mode)
  const ssl = type === 'mysql'
    ? verify || ['require', 'required'].includes(mode) || ['true', '1'].includes(flag)
    : type === 'redshift' || (mode !== 'disable' && flag !== 'false' && flag !== '0')
  return { ssl, sslVerify: ssl && mode !== 'no-verify' }
}

export function mysqlTlsOptions(credentials) {
  // Older releases did not set ssl for verify-full MySQL URLs. Honor the
  // explicit URL request on reconnect as well as in the new connection form.
  const url = credentials.connectionString ? new URL(credentials.connectionString) : null
  const requireVerification = url && VERIFY_MODES.has(url.searchParams.get('sslmode')?.toLowerCase())
  if (!credentials.ssl && !requireVerification) return false
  const verify = Boolean(requireVerification) || credentials.sslVerify === true
  return { rejectUnauthorized: verify, verifyIdentity: verify }
}
