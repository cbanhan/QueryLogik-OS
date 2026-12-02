export const MAX_PINNED_SESSION_TABS = 3
export const MAX_SESSION_TITLE_LENGTH = 80

export function createSessionActivityTracker() {
  const counts = new Map()
  return {
    begin(sessionId) {
      if (!sessionId) return
      counts.set(sessionId, (counts.get(sessionId) || 0) + 1)
    },
    end(sessionId) {
      const next = (counts.get(sessionId) || 0) - 1
      if (next > 0) counts.set(sessionId, next)
      else counts.delete(sessionId)
    },
    isActive(sessionId) {
      return (counts.get(sessionId) || 0) > 0
    }
  }
}

export function isSessionTabPinned(session) {
  return Number.isFinite(session?.pinnedAt)
}

function orderValue(session) {
  const value = session?.tabOrder
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function sortSessionTabs(sessions = []) {
  return sessions
    .map((session, index) => ({ session, index }))
    .sort((a, b) => {
      const pinDifference = Number(isSessionTabPinned(b.session)) - Number(isSessionTabPinned(a.session))
      if (pinDifference) return pinDifference

      const aOrder = orderValue(a.session)
      const bOrder = orderValue(b.session)
      if (aOrder !== null && bOrder !== null && aOrder !== bOrder) return aOrder - bOrder
      if (aOrder !== null && bOrder === null) return 1
      if (aOrder === null && bOrder !== null) return -1
      return a.index - b.index
    })
    .map(({ session }) => session)
}

export function normalizeSessionTitle(title) {
  const value = typeof title === 'string' ? title.trim() : ''
  if (!value) return { ok: false, error: 'Tab name cannot be blank.' }
  return { ok: true, title: value.slice(0, MAX_SESSION_TITLE_LENGTH) }
}

export function renameSessionTab(sessions = [], { scopeKey, sessionId, title } = {}) {
  if (!scopeKey || !sessionId) return { ok: false, error: 'Invalid tab rename request.' }
  const normalized = normalizeSessionTitle(title)
  if (!normalized.ok) return normalized
  const target = sessions.find(session => session?.id === sessionId && session?.scopeKey === scopeKey)
  if (!target) return { ok: false, error: 'Session not found for this connection.' }

  const nextSessions = sessions.map(session => (
    session?.id === sessionId && session?.scopeKey === scopeKey
      ? { ...session, title: normalized.title, titleManuallySet: true }
      : session
  ))
  return {
    ok: true,
    session: nextSessions.find(session => session?.id === sessionId),
    sessions: nextSessions,
    scopedSessions: sortSessionTabs(nextSessions.filter(session => session?.scopeKey === scopeKey))
  }
}

export function nextDuplicateSessionTitle(sessions = [], scopeKey, sourceTitle) {
  const rawTitle = typeof sourceTitle === 'string' && sourceTitle.trim() ? sourceTitle.trim() : 'New session'
  const suffixMatch = rawTitle.match(/^(.*) \(copy(?: (\d+))?\)$/i)
  const rootTitle = (suffixMatch?.[1] || rawTitle).trim() || 'New session'
  const existing = new Set(
    sessions
      .filter(session => session?.scopeKey === scopeKey)
      .map(session => String(session?.title || '').trim().toLowerCase())
  )
  let copyNumber = 1
  let candidate = ''
  do {
    const suffix = copyNumber === 1 ? ' (copy)' : ` (copy ${copyNumber})`
    const availableRootLength = Math.max(1, MAX_SESSION_TITLE_LENGTH - suffix.length)
    candidate = `${rootTitle.slice(0, availableRootLength).trim()}${suffix}`
    if (!existing.has(candidate.toLowerCase())) break
    copyNumber += 1
  } while (true)
  return candidate
}

export function duplicateSessionTabMetadata(sessions = [], { scopeKey, sessionId, newSessionId, now } = {}) {
  if (!scopeKey || !sessionId || !newSessionId) return { ok: false, error: 'Invalid duplicate request.' }
  const scoped = sortSessionTabs(sessions.filter(session => session?.scopeKey === scopeKey))
  const source = scoped.find(session => session?.id === sessionId)
  if (!source) return { ok: false, error: 'Session not found for this connection.' }

  const createdAt = now || new Date().toISOString()
  const duplicate = {
    id: newSessionId,
    scopeKey,
    title: nextDuplicateSessionTitle(sessions, scopeKey, source.title),
    titleManuallySet: true,
    createdAt,
    copiedFromSessionId: sessionId,
    copiedFromScopeKey: scopeKey
  }
  const unpinned = scoped.filter(session => !isSessionTabPinned(session))
  const sourceIndex = unpinned.findIndex(session => session.id === sessionId)
  const insertAt = sourceIndex >= 0 ? sourceIndex + 1 : 0
  const orderedUnpinned = [...unpinned.slice(0, insertAt), duplicate, ...unpinned.slice(insertAt)]
  const orderById = new Map(orderedUnpinned.map((session, index) => [session.id, index]))
  const withDuplicate = [...sessions, duplicate].map(session => (
    session?.scopeKey === scopeKey && !isSessionTabPinned(session) && orderById.has(session.id)
      ? { ...session, tabOrder: orderById.get(session.id) }
      : session
  ))

  return {
    ok: true,
    session: withDuplicate.find(session => session.id === newSessionId),
    sessions: withDuplicate,
    scopedSessions: sortSessionTabs(withDuplicate.filter(session => session?.scopeKey === scopeKey))
  }
}

function applyPartitionOrder(sessions, scopeKey, pinned, orderedIds) {
  const orderById = new Map(orderedIds.map((id, index) => [id, index]))
  return sessions.map(session => (
    session?.scopeKey === scopeKey && isSessionTabPinned(session) === pinned && orderById.has(session.id)
      ? { ...session, tabOrder: orderById.get(session.id) }
      : session
  ))
}

export function reorderSessionTabs(sessions = [], { scopeKey, pinned, orderedSessionIds } = {}) {
  if (!scopeKey || typeof pinned !== 'boolean' || !Array.isArray(orderedSessionIds)) {
    return { ok: false, error: 'Invalid tab order request.' }
  }

  const scoped = sortSessionTabs(sessions.filter(session => session?.scopeKey === scopeKey))
  const expectedIds = scoped
    .filter(session => isSessionTabPinned(session) === pinned)
    .map(session => session.id)
  const uniqueIds = new Set(orderedSessionIds)
  if (
    uniqueIds.size !== orderedSessionIds.length ||
    expectedIds.length !== orderedSessionIds.length ||
    expectedIds.some(id => !uniqueIds.has(id))
  ) {
    return { ok: false, error: 'Tab order is stale. Refresh the chat and try again.' }
  }

  const nextSessions = applyPartitionOrder(sessions, scopeKey, pinned, orderedSessionIds)
  return {
    ok: true,
    sessions: nextSessions,
    scopedSessions: sortSessionTabs(nextSessions.filter(session => session?.scopeKey === scopeKey))
  }
}

export function updateSessionTabPin(sessions = [], { scopeKey, sessionId, pinned, now = Date.now() } = {}) {
  if (!scopeKey || !sessionId || typeof pinned !== 'boolean') {
    return { ok: false, error: 'Invalid tab pin request.' }
  }

  const scoped = sortSessionTabs(sessions.filter(session => session?.scopeKey === scopeKey))
  const target = scoped.find(session => session.id === sessionId)
  if (!target) return { ok: false, error: 'Session not found for this connection.' }

  const currentlyPinned = isSessionTabPinned(target)
  if (currentlyPinned === pinned) {
    return { ok: true, sessions, scopedSessions: scoped }
  }

  if (pinned && scoped.filter(isSessionTabPinned).length >= MAX_PINNED_SESSION_TABS) {
    return { ok: false, error: `You can pin up to ${MAX_PINNED_SESSION_TABS} tabs in this chat.` }
  }

  let nextSessions = sessions.map(session => {
    if (session.id !== sessionId || session.scopeKey !== scopeKey) return session
    if (pinned) return { ...session, pinnedAt: Number(now) }
    const next = { ...session }
    delete next.pinnedAt
    return next
  })

  const pinnedIds = scoped.filter(isSessionTabPinned).map(session => session.id).filter(id => id !== sessionId)
  const unpinnedIds = scoped.filter(session => !isSessionTabPinned(session)).map(session => session.id).filter(id => id !== sessionId)
  if (pinned) pinnedIds.push(sessionId)
  else unpinnedIds.push(sessionId)
  nextSessions = applyPartitionOrder(nextSessions, scopeKey, true, pinnedIds)
  nextSessions = applyPartitionOrder(nextSessions, scopeKey, false, unpinnedIds)

  return {
    ok: true,
    sessions: nextSessions,
    scopedSessions: sortSessionTabs(nextSessions.filter(session => session?.scopeKey === scopeKey))
  }
}
