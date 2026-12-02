import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COMMAND_PROMPT_MAX_LENGTH,
  createCommandExportDocument,
  commandScopeRecord,
  normalizeCommandName,
  normalizeCommandsStore,
  removedCommandScopeKeys,
  sortCommands,
  previewCommandImport,
  validateCommandFields
} from '../src/main/commands.mjs'
import { extractMentionTokens, findMentionIssues, mentionToken } from '../src/shared/commandMentions.mjs'
import { commandPromptLengthState } from '../src/shared/commandLimits.mjs'

test('command input normalizes names while preserving prompt whitespace', () => {
  const result = validateCommandFields({ name: '/Weekly-Revenue', description: '  Finance  ', prompt: '  first line\n@orders  ' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value, { name: 'weekly-revenue', description: 'Finance', prompt: '  first line\n@orders  ' })
  assert.equal(normalizeCommandName('///ABC_1'), 'abc_1')
})

test('command validation enforces field and patch contracts', () => {
  assert.equal(validateCommandFields({ name: 'bad name', description: '', prompt: 'x' }).ok, false)
  assert.equal(validateCommandFields({ name: 'ok', description: '', prompt: '   ' }).ok, false)
  assert.equal(validateCommandFields({}, { partial: true }).ok, false)
  assert.equal(validateCommandFields({ prompt: 'x', secret: 'no' }, { partial: true }).ok, false)
})

test('command prompt limit accepts the ceiling and preserves an oversized draft length', () => {
  const atLimit = 'x'.repeat(COMMAND_PROMPT_MAX_LENGTH)
  const oversized = `${atLimit}x`

  assert.equal(validateCommandFields({ name: 'at-limit', description: '', prompt: atLimit }).ok, true)
  assert.equal(validateCommandFields({ name: 'over-limit', description: '', prompt: oversized }).ok, false)
  assert.deepEqual(commandPromptLengthState(oversized), {
    length: COMMAND_PROMPT_MAX_LENGTH + 1,
    limit: COMMAND_PROMPT_MAX_LENGTH,
    overLimit: true
  })
})

test('store migration drops malformed and duplicate nested records', () => {
  const normalized = normalizeCommandsStore({
    'connection:one': [
      { id: '2', name: 'Sales', description: '', prompt: 'new', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z' },
      { id: '1', name: 'sales', description: '', prompt: 'duplicate', createdAt: '2026-01-01T00:00:00.000Z' },
      null
    ],
    'schemaPlan:nope': [],
    'group:broken': 'not-an-array'
  })
  assert.deepEqual(Object.keys(normalized), ['connection:one'])
  assert.equal(normalized['connection:one'].length, 1)
  assert.equal(normalized['connection:one'][0].name, 'sales')
})

test('commands sort by most recent update', () => {
  const sorted = sortCommands([
    { name: 'old', updatedAt: '2026-01-01T00:00:00.000Z' },
    { name: 'new', updatedAt: '2026-02-01T00:00:00.000Z' }
  ])
  assert.equal(sorted[0].name, 'new')
})

test('command exports contain only the portable versioned fields', () => {
  const document = createCommandExportDocument([{
    id: 'secret-local-id',
    name: 'weekly',
    description: 'Weekly summary',
    prompt: 'Compare @orders\nby week',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
    password: 'never-export'
  }])

  assert.deepEqual(document, {
    format: 'querylogik-commands',
    version: 1,
    commands: [{ name: 'weekly', description: 'Weekly summary', prompt: 'Compare @orders\nby week' }]
  })
})

test('command import preview validates records and blocks case-insensitive collisions', () => {
  const preview = previewCommandImport({
    format: 'querylogik-commands',
    version: 1,
    commands: [
      { name: 'Revenue', description: '', prompt: 'Keep  @orders\nformatting' },
      { name: 'revenue', description: '', prompt: 'duplicate in file' },
      { name: 'Existing', description: '', prompt: 'conflict' },
      { name: 'bad name', description: '', prompt: 'invalid' }
    ]
  }, [{ name: 'existing' }])

  assert.equal(preview.ok, true)
  assert.equal(preview.readyCount, 1)
  assert.equal(preview.skippedCount, 3)
  assert.deepEqual(preview.items[0].command, {
    name: 'revenue',
    description: '',
    prompt: 'Keep  @orders\nformatting'
  })
  assert.match(preview.items[1].reason, /already exists/i)
  assert.match(preview.items[2].reason, /cannot upload/i)
  assert.match(preview.items[3].reason, /letters, numbers/i)
})

test('command import preview rejects unversioned or embellished documents', () => {
  assert.equal(previewCommandImport({ commands: [] }).ok, false)
  assert.equal(previewCommandImport({ format: 'querylogik-commands', version: 1, commands: [], credentials: {} }).ok, false)
})

test('scope validation accepts relational singles and groups but rejects Redis and mismatches', () => {
  const store = { savedConnections: [
    { id: 'pg', type: 'postgres' },
    { id: 'sqlite', type: 'sqlite' },
    { id: 'redis', type: 'redis' },
    { id: 'team', type: 'group' }
  ] }
  assert.equal(commandScopeRecord(store, 'connection:pg')?.id, 'pg')
  assert.equal(commandScopeRecord(store, 'connection:sqlite')?.id, 'sqlite')
  assert.equal(commandScopeRecord(store, 'group:team')?.id, 'team')
  assert.equal(commandScopeRecord(store, 'connection:redis'), null)
  assert.equal(commandScopeRecord(store, 'group:pg'), null)
  assert.equal(commandScopeRecord(store, 'schemaPlan:one'), null)
})

test('connection deletion cleanup includes implicitly removed groups', () => {
  const previous = [
    { id: 'one', type: 'postgres' },
    { id: 'two', type: 'postgres' },
    { id: 'team', type: 'group', connections: ['one', 'two'] }
  ]
  const next = [{ id: 'two', type: 'postgres' }]
  assert.deepEqual(removedCommandScopeKeys(previous, next), ['connection:one', 'group:team'])
})

test('mention resolution distinguishes qualified, ambiguous, and missing references', () => {
  const tables = [
    { name: 'orders', schema: 'public', databaseId: 'a', databaseMentionAlias: 'east' },
    { name: 'orders', schema: 'sales', databaseId: 'b', databaseMentionAlias: 'west' },
    { name: 'customers', schema: 'public', databaseId: 'a', databaseMentionAlias: 'east' }
  ]
  assert.equal(mentionToken(tables[0], tables), 'east.orders')
  assert.deepEqual(extractMentionTokens('Use @east.orders. and (@missing), not a@domain.com'), ['east.orders', 'missing'])
  assert.deepEqual(findMentionIssues('Compare @orders, @east.orders, and @missing', tables), [
    { token: 'orders', type: 'ambiguous' },
    { token: 'missing', type: 'missing' }
  ])
})

test('single-connection schema-qualified references resolve when table names collide', () => {
  const tables = [
    { name: 'events', schema: 'public' },
    { name: 'events', schema: 'audit' }
  ]
  assert.equal(mentionToken(tables[1], tables), 'audit.events')
  assert.deepEqual(findMentionIssues('Inspect @audit.events', tables), [])
})
