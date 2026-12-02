import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createSessionActivityTracker,
  duplicateSessionTabMetadata,
  MAX_PINNED_SESSION_TABS,
  MAX_SESSION_TITLE_LENGTH,
  nextDuplicateSessionTitle,
  renameSessionTab,
  reorderSessionTabs,
  sortSessionTabs,
  updateSessionTabPin
} from '../src/main/sessionTabs.mjs'

const scopeKey = 'connection:one'

function session(id, extras = {}) {
  return { id, scopeKey, title: id, createdAt: '2026-01-01T00:00:00.000Z', ...extras }
}

test('pinned session tabs sort before unpinned tabs and preserve partition order', () => {
  const sorted = sortSessionTabs([
    session('u2', { tabOrder: 1 }),
    session('p2', { pinnedAt: 2, tabOrder: 1 }),
    session('u1', { tabOrder: 0 }),
    session('p1', { pinnedAt: 1, tabOrder: 0 })
  ])
  assert.deepEqual(sorted.map(item => item.id), ['p1', 'p2', 'u1', 'u2'])
})

test('reordering only changes the requested pin partition', () => {
  const sessions = [
    session('p1', { pinnedAt: 1, tabOrder: 0 }),
    session('p2', { pinnedAt: 2, tabOrder: 1 }),
    session('u1', { tabOrder: 0 }),
    session('u2', { tabOrder: 1 })
  ]
  const result = reorderSessionTabs(sessions, {
    scopeKey,
    pinned: false,
    orderedSessionIds: ['u2', 'u1']
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.scopedSessions.map(item => item.id), ['p1', 'p2', 'u2', 'u1'])
  assert.deepEqual(result.scopedSessions.filter(item => item.pinnedAt).map(item => item.id), ['p1', 'p2'])
})

test('cross-partition and stale reorder payloads are rejected', () => {
  const sessions = [session('p1', { pinnedAt: 1 }), session('u1')]
  const result = reorderSessionTabs(sessions, {
    scopeKey,
    pinned: false,
    orderedSessionIds: ['p1', 'u1']
  })
  assert.equal(result.ok, false)
  assert.match(result.error, /stale/i)
})

test('pinning appends to the pinned partition and unpinning appends to unpinned tabs', () => {
  const sessions = [
    session('p1', { pinnedAt: 1, tabOrder: 0 }),
    session('u1', { tabOrder: 0 }),
    session('u2', { tabOrder: 1 })
  ]
  const pinned = updateSessionTabPin(sessions, { scopeKey, sessionId: 'u1', pinned: true, now: 10 })
  assert.deepEqual(pinned.scopedSessions.map(item => item.id), ['p1', 'u1', 'u2'])
  assert.equal(pinned.scopedSessions.find(item => item.id === 'u1').pinnedAt, 10)

  const unpinned = updateSessionTabPin(pinned.sessions, { scopeKey, sessionId: 'p1', pinned: false })
  assert.deepEqual(unpinned.scopedSessions.map(item => item.id), ['u1', 'u2', 'p1'])
  assert.equal('pinnedAt' in unpinned.scopedSessions.find(item => item.id === 'p1'), false)
})

test('the main-process helper enforces three pinned tabs per scope', () => {
  const sessions = Array.from({ length: MAX_PINNED_SESSION_TABS }, (_, index) => (
    session(`p${index}`, { pinnedAt: index + 1, tabOrder: index })
  ))
  sessions.push(session('u1'))
  sessions.push({ ...session('other', { pinnedAt: 1 }), scopeKey: 'connection:two' })

  const result = updateSessionTabPin(sessions, { scopeKey, sessionId: 'u1', pinned: true })
  assert.equal(result.ok, false)
  assert.match(result.error, /up to 3 tabs/i)
})

test('new and copied session metadata is not treated as pinned', () => {
  const sorted = sortSessionTabs([
    session('new'),
    session('copied', { copiedFromSessionId: 'source' }),
    session('pinned', { pinnedAt: 1 })
  ])
  assert.deepEqual(sorted.map(item => item.id), ['pinned', 'new', 'copied'])
})

test('manual tab rename trims the title, persists authority, and rejects blank names', () => {
  const sessions = [session('one'), session('other', { scopeKey: 'connection:two' })]
  const renamed = renameSessionTab(sessions, {
    scopeKey,
    sessionId: 'one',
    title: '  Revenue review  '
  })
  assert.equal(renamed.ok, true)
  assert.equal(renamed.session.title, 'Revenue review')
  assert.equal(renamed.session.titleManuallySet, true)
  assert.equal(renameSessionTab([session('new', { title: 'New session' })], {
    scopeKey,
    sessionId: 'new',
    title: 'New session'
  }).session.titleManuallySet, true)
  assert.equal(renameSessionTab(sessions, { scopeKey, sessionId: 'one', title: '   ' }).ok, false)
  assert.equal(renameSessionTab(sessions, { scopeKey: 'connection:two', sessionId: 'one', title: 'Nope' }).ok, false)
  assert.equal(renameSessionTab(sessions, { scopeKey, sessionId: 'one', title: 'x'.repeat(100) }).session.title.length, MAX_SESSION_TITLE_LENGTH)
})

test('duplicate titles are collision-safe and understand existing copy suffixes', () => {
  const sessions = [session('one', { title: 'Revenue' }), session('two', { title: 'Revenue (copy)' })]
  assert.equal(nextDuplicateSessionTitle(sessions, scopeKey, 'Revenue'), 'Revenue (copy 2)')
  assert.equal(nextDuplicateSessionTitle(sessions, scopeKey, 'Revenue (copy)'), 'Revenue (copy 2)')

  const longTitle = 'x'.repeat(MAX_SESSION_TITLE_LENGTH)
  const firstLongCopy = nextDuplicateSessionTitle([], scopeKey, longTitle)
  const secondLongCopy = nextDuplicateSessionTitle([session('long', { title: firstLongCopy })], scopeKey, longTitle)
  assert.equal(firstLongCopy.length, MAX_SESSION_TITLE_LENGTH)
  assert.equal(secondLongCopy.length, MAX_SESSION_TITLE_LENGTH)
  assert.notEqual(firstLongCopy, secondLongCopy)
})

test('duplicates are unpinned and placed after an unpinned source', () => {
  const sessions = [
    session('pinned', { pinnedAt: 1, tabOrder: 0 }),
    session('one', { title: 'Revenue', tabOrder: 0 }),
    session('two', { title: 'Costs', tabOrder: 1 })
  ]
  const result = duplicateSessionTabMetadata(sessions, {
    scopeKey,
    sessionId: 'one',
    newSessionId: 'duplicate',
    now: '2026-02-01T00:00:00.000Z'
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.scopedSessions.map(item => item.id), ['pinned', 'one', 'duplicate', 'two'])
  assert.equal(result.session.title, 'Revenue (copy)')
  assert.equal(result.session.titleManuallySet, true)
  assert.equal('pinnedAt' in result.session, false)
})

test('session activity tracking remains active until every overlapping run ends', () => {
  const tracker = createSessionActivityTracker()
  tracker.begin('one')
  tracker.begin('one')
  tracker.begin('two')
  assert.equal(tracker.isActive('one'), true)
  tracker.end('one')
  assert.equal(tracker.isActive('one'), true)
  tracker.end('one')
  assert.equal(tracker.isActive('one'), false)
  assert.equal(tracker.isActive('two'), true)
  tracker.end('missing')
  assert.equal(tracker.isActive('two'), true)
})
