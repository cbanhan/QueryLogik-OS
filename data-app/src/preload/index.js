import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('api', {
  d1OpenHelp: (field) => ipcRenderer.invoke('d1:openHelp', field),
  // DB
  dbTest: (credentials) => ipcRenderer.invoke('db:test', credentials),
  dbConnect: (credentials) => ipcRenderer.invoke('db:connect', credentials),
  dbConnectGroup: (groupId) => ipcRenderer.invoke('db:connectGroup', groupId),
  dbReconnect: () => ipcRenderer.invoke('db:reconnect'),
  activeScopeSet: (scopeKey) => ipcRenderer.invoke('activeScope:set', scopeKey),
  dbDisconnect: () => ipcRenderer.invoke('db:disconnect'),

  // DB query
  dbQuery: (sql) => ipcRenderer.invoke('db:query', sql),
  dbQueryStop: () => ipcRenderer.invoke('db:queryStop'),
  dbSchema: () => ipcRenderer.invoke('db:schema'),
  dbTableSchema: (tableRef) => ipcRenderer.invoke('db:tableSchema', tableRef),
  redisKeys: (opts) => ipcRenderer.invoke('redis:keys', opts),
  redisGet: (key) => ipcRenderer.invoke('redis:get', key),
  openSqliteFile: () => ipcRenderer.invoke('dialog:openSqliteFile'),
  createSqliteFile: () => ipcRenderer.invoke('dialog:createSqliteFile'),

  // CSV import (explicit user-confirmed writes)
  csvOpen: () => ipcRenderer.invoke('csv:open'),
  csvColumns: (payload) => ipcRenderer.invoke('csv:columns', payload),
  csvPreview: (payload) => ipcRenderer.invoke('csv:preview', payload),
  csvExecute: (payload) => ipcRenderer.invoke('csv:execute', payload),
  csvRelease: (id) => ipcRenderer.invoke('csv:release', { id }),
  onCsvProgress: (callback) => {
    const listener = (_, payload) => callback(payload)
    ipcRenderer.on('csv:progress', listener)
    return () => ipcRenderer.removeListener('csv:progress', listener)
  },

  // Sessions
  sessionsList: (scopeKey) => ipcRenderer.invoke('sessions:list', scopeKey),
  sessionsCreate: (opts) => ipcRenderer.invoke('sessions:create', opts),
  sessionsRename: (payload) => ipcRenderer.invoke('sessions:rename', payload),
  sessionsDuplicate: (payload) => ipcRenderer.invoke('sessions:duplicate', payload),
  sessionsCopyToGroup: (payload) => ipcRenderer.invoke('sessions:copyToGroup', payload),
  sessionsExportTranscriptPdf: (payload) => ipcRenderer.invoke('sessions:exportTranscriptPdf', payload),
  sessionsMessages: (id, scopeKey) => ipcRenderer.invoke('sessions:messages', id, scopeKey),
  sessionsDelete: (id, scopeKey) => ipcRenderer.invoke('sessions:delete', id, scopeKey),
  sessionsReorder: (payload) => ipcRenderer.invoke('sessions:reorder', payload),
  sessionsSetPinned: (payload) => ipcRenderer.invoke('sessions:setPinned', payload),

  advancedChartExport: (payload) => ipcRenderer.invoke('charts:export', payload),

  // Chat
  chatSend: (payload) => ipcRenderer.invoke('chat:send', payload),
  chatStop: () => ipcRenderer.invoke('chat:stop'),

  // Schema planner
  schemaSend: (payload) => ipcRenderer.invoke('schema:send', payload),
  schemaChatStop: () => ipcRenderer.invoke('schema:stop'),
  schemaPlansList: () => ipcRenderer.invoke('schema:plans-list'),
  schemaPlanCreate: (name) => ipcRenderer.invoke('schema:plan-create', name),
  schemaPlanRename: (planId, name) => ipcRenderer.invoke('schema:plan-rename', planId, name),
  schemaPlanDelete: (planId) => ipcRenderer.invoke('schema:plan-delete', planId),
  schemaPlanGet: (connKey) => ipcRenderer.invoke('schema:plan-get', connKey),
  schemaPlanSave: (connKey, plan) => ipcRenderer.invoke('schema:plan-save', connKey, plan),
  schemaExportPng: (payload) => ipcRenderer.invoke('schema:export-png', payload),

  // Reports
  reportsList: (sessionId, scopeKey) => ipcRenderer.invoke('reports:list', sessionId, scopeKey),
  reportsGet: (sessionId, scopeKey, reportId) => ipcRenderer.invoke('reports:get', sessionId, scopeKey, reportId),
  reportsDelete: (sessionId, scopeKey, reportId) => ipcRenderer.invoke('reports:delete', sessionId, scopeKey, reportId),
  reportsUpdateTitle: (sessionId, scopeKey, reportId, title) => ipcRenderer.invoke('reports:updateTitle', sessionId, scopeKey, reportId, title),
  reportsExport: (payload) => ipcRenderer.invoke('reports:export', payload),
  richResponseExport: (payload) => ipcRenderer.invoke('richResponses:export', payload),
  pinsList: (sessionId, scopeKey) => ipcRenderer.invoke('pins:list', sessionId, scopeKey),
  pinsCreate: (sessionId, scopeKey, pointer) => ipcRenderer.invoke('pins:create', sessionId, scopeKey, pointer),
  pinsDelete: (sessionId, scopeKey, pinId) => ipcRenderer.invoke('pins:delete', sessionId, scopeKey, pinId),

  // Connection context
  groupRulesGet: (scopeKey) => ipcRenderer.invoke('context:groupRules', scopeKey),
  groupRulesSet: (scopeKey, patch) => ipcRenderer.invoke('context:setGroupRules', scopeKey, patch),
  memberRulesSave: (scopeKey, memberId, rules, expectedRules) => ipcRenderer.invoke('context:saveMemberRules', scopeKey, memberId, rules, expectedRules),
  contextGet: (key) => ipcRenderer.invoke('context:get', key),
  contextSave: (key, text) => ipcRenderer.invoke('context:save', key, text),
  sqlDraftGet: (connKey, sessionId) => ipcRenderer.invoke('sqlDraft:get', connKey, sessionId),
  sqlDraftSave: (connKey, sessionId, text) => ipcRenderer.invoke('sqlDraft:save', connKey, sessionId, text),
  savedSqlsList: (connKey) => ipcRenderer.invoke('savedSqls:list', connKey),
  savedSqlsSave: (connKey, entry) => ipcRenderer.invoke('savedSqls:save', connKey, entry),
  savedSqlsUpdate: (connKey, id, patch) => ipcRenderer.invoke('savedSqls:update', connKey, id, patch),
  savedSqlsDelete: (connKey, id) => ipcRenderer.invoke('savedSqls:delete', connKey, id),
  commandsList: (scopeKey) => ipcRenderer.invoke('commands:list', scopeKey),
  commandsCreate: (scopeKey, entry) => ipcRenderer.invoke('commands:create', scopeKey, entry),
  commandsUpdate: (scopeKey, id, patch) => ipcRenderer.invoke('commands:update', scopeKey, id, patch),
  commandsDelete: (scopeKey, id) => ipcRenderer.invoke('commands:delete', scopeKey, id),
  commandsExport: (scopeKey, id) => ipcRenderer.invoke('commands:export', scopeKey, id),
  commandsImportPreview: (scopeKey) => ipcRenderer.invoke('commands:importPreview', scopeKey),
  commandsImport: (scopeKey, commands) => ipcRenderer.invoke('commands:import', scopeKey, commands),

  modelGet: (connKey) => ipcRenderer.invoke('model:get', connKey),
  modelSet: (connKey, model) => ipcRenderer.invoke('model:set', connKey, model),

  // Onboarding
  onboardingGet: () => ipcRenderer.invoke('onboarding:get'),
  onboardingMarkGuidedUserEducationTipsSeen: () => ipcRenderer.invoke('onboarding:markGuidedUserEducationTipsSeen'),

  // Saved connections
  connectionsExportProfile: (id, options) => ipcRenderer.invoke('connections:exportProfile', id, options),
  connectionsImportProfile: () => ipcRenderer.invoke('connections:importProfile'),
  connectionsList: () => ipcRenderer.invoke('connections:list'),
  connectionsSave: (conn) => ipcRenderer.invoke('connections:save', conn),
  connectionsUpdateMetadata: (id, patch) => ipcRenderer.invoke('connections:updateMetadata', id, patch),
  connectionsDelete: (id) => ipcRenderer.invoke('connections:delete', id),

  // Config
  hasApiKey: () => ipcRenderer.invoke('config:hasApiKey'),
  saveValidatedApiKey: (key) => ipcRenderer.invoke('config:saveValidatedApiKey', key),
  clearApiKey: () => ipcRenderer.invoke('config:clearApiKey'),
  getApiKey: () => ipcRenderer.invoke('config:getApiKey'),

  // App
  getUpdateStatus: () => ipcRenderer.invoke('app:getUpdateStatus'),
  openChangelog: () => ipcRenderer.invoke('app:openChangelog'),
  checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates'),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
  previewUpdateBanner: () => ipcRenderer.invoke('app:previewUpdateBanner'),
  sendErrorReport: (payload) => ipcRenderer.invoke('app:sendErrorReport', payload),
  resizeForRecording: () => ipcRenderer.invoke('app:resizeForRecording'),

  // Streaming events (renderer subscribes)
  onChatStream: (cb) => {
    const handler = (_, data) => cb(data)
    ipcRenderer.on('chat:stream', handler)
    return () => ipcRenderer.removeListener('chat:stream', handler)
  },
  onSchemaStream: (cb) => {
    const handler = (_, data) => cb(data)
    ipcRenderer.on('schema:stream', handler)
    return () => ipcRenderer.removeListener('schema:stream', handler)
  },
  onSessionRenamed: (cb) => {
    const handler = (_, data) => cb(data)
    ipcRenderer.on('session:renamed', handler)
    return () => ipcRenderer.removeListener('session:renamed', handler)
  },
  onUpdateStatus: (cb) => {
    const handler = (_, data) => cb(data)
    ipcRenderer.on('app:updateStatus', handler)
    return () => ipcRenderer.removeListener('app:updateStatus', handler)
  },
  onConnectionLost: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('db:connectionLost', handler)
    return () => ipcRenderer.removeListener('db:connectionLost', handler)
  }
})
