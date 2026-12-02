const sqlExecutionCache = new Map()
const invalidatedSqlExecutionKeys = new Set()

export function createEmptySqlExecutionState() {
  return {
    results: null,
    error: null,
    executionError: null,
    isRunning: false,
    queryStartedAt: null,
    runId: null,
    selectedDatabaseId: null,
    databaseId: null,
    databaseName: null
  }
}

export function sqlExecutionKey(scopeKey, sessionId, sqlTabId) {
  if (!scopeKey || !sessionId || !sqlTabId) return null
  return JSON.stringify([scopeKey, sessionId, sqlTabId])
}

export function getSqlExecutionState(key) {
  if (!key) return createEmptySqlExecutionState()
  if (invalidatedSqlExecutionKeys.has(key)) return createEmptySqlExecutionState()
  if (!sqlExecutionCache.has(key)) {
    sqlExecutionCache.set(key, createEmptySqlExecutionState())
  }
  return sqlExecutionCache.get(key)
}

export function updateSqlExecutionState(key, update) {
  if (!key) return createEmptySqlExecutionState()
  if (invalidatedSqlExecutionKeys.has(key)) return createEmptySqlExecutionState()
  const current = getSqlExecutionState(key)
  const patch = typeof update === 'function' ? update(current) : update
  const next = { ...current, ...(patch || {}) }
  sqlExecutionCache.set(key, next)
  return next
}

export function deleteSqlExecutionState(key) {
  if (!key) return
  sqlExecutionCache.delete(key)
  invalidatedSqlExecutionKeys.add(key)
}

export function deleteSessionSqlExecutionStates(scopeKey, sessionId) {
  if (!scopeKey || !sessionId) return
  for (const key of sqlExecutionCache.keys()) {
    try {
      const [cachedScopeKey, cachedSessionId] = JSON.parse(key)
      if (cachedScopeKey === scopeKey && cachedSessionId === sessionId) {
        sqlExecutionCache.delete(key)
        invalidatedSqlExecutionKeys.add(key)
      }
    } catch {
      // Ignore malformed third-party keys rather than disrupting session cleanup.
    }
  }
}

export function hasRunningSqlExecution(exceptKey = null) {
  for (const [key, state] of sqlExecutionCache.entries()) {
    if (key !== exceptKey && state?.isRunning) return true
  }
  return false
}

export function hasRunningSqlExecutionForSession(scopeKey, sessionId) {
  for (const [key, state] of sqlExecutionCache.entries()) {
    if (!state?.isRunning) continue
    try {
      const [cachedScopeKey, cachedSessionId] = JSON.parse(key)
      if (cachedScopeKey === scopeKey && cachedSessionId === sessionId) return true
    } catch {
      // Ignore malformed third-party keys.
    }
  }
  return false
}

export function hasRunningSqlExecutionForTab(scopeKey, sqlTabId) {
  for (const [key, state] of sqlExecutionCache.entries()) {
    if (!state?.isRunning) continue
    try {
      const [cachedScopeKey, , cachedSqlTabId] = JSON.parse(key)
      if (cachedScopeKey === scopeKey && cachedSqlTabId === sqlTabId) return true
    } catch {
      // Ignore malformed third-party keys.
    }
  }
  return false
}

export function deleteSqlTabExecutionStates(scopeKey, sqlTabId) {
  if (!scopeKey || !sqlTabId) return
  for (const key of sqlExecutionCache.keys()) {
    try {
      const [cachedScopeKey, , cachedSqlTabId] = JSON.parse(key)
      if (cachedScopeKey === scopeKey && cachedSqlTabId === sqlTabId) {
        sqlExecutionCache.delete(key)
        invalidatedSqlExecutionKeys.add(key)
      }
    } catch {
      // Ignore malformed third-party keys rather than disrupting tab cleanup.
    }
  }
}

export function clearSqlExecutionCache() {
  sqlExecutionCache.clear()
  invalidatedSqlExecutionKeys.clear()
}
