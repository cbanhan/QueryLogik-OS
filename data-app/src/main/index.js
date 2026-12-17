import { encryptSecret } from './credentialStorage.mjs'
import { connectionUrlFields } from '../shared/connectionSecurity.mjs'
import { validateDistribution, updateCapability } from '../shared/distribution.mjs'
import { captureReportPng, REPORT_PDF_OPTIONS } from './reports/capture.mjs'
import { REPORT_WIDTH } from '../shared/reports/document.mjs'
import { buildSqlDraftCheckMessage, buildSqlDraftCheckPrompt, resolveSqlDraftCheck } from '../shared/sqlDraftChecks.mjs'
import { D1_HELP } from '../shared/d1Help.mjs'
import { validateD1Credentials } from './d1.mjs'
import { buildTranscriptExportHtml } from './transcriptExport.mjs'
import { appendChartReference } from '../shared/chartReferences.mjs'
import { chartCatalog, findChart, resolveChartInput, reviseChart } from './charts/session.mjs'
import { normalizeAdvancedChart } from '../shared/advancedCharts.mjs'
import { renderAdvancedChartSvg, advancedChartExportHtml } from './charts/export.mjs'
import { getDevConnectionProfile } from './devConnectionProfile.mjs'
import { registerCsvImport } from './csvImport/ipc.mjs'
import { app, BrowserWindow, ipcMain as nativeIpc, safeStorage, dialog, shell, session as electronSession } from 'electron'
import { createRendererSecurity, rendererEntry } from './rendererSecurity.mjs'
import electronUpdater from 'electron-updater'
import Anthropic from '@anthropic-ai/sdk'
import { basename, extname, join } from 'path'
import { randomUUID } from 'crypto'
import { readFile, stat, writeFile } from 'fs/promises'
import { connectToDb, disconnectFromDb, runQuery, runQueryUnrestricted, getSchema, getSchemaTree, getTableSchema, cancelActiveQuery, attachClientErrorHandler } from './db.js'
import { groupRuleSettings, groupRulesView, updateGroupRuleSettings, updateMemberRules } from './groupRules.mjs'
import { PROFILE_MAX_BYTES, createConnectionProfile, parseConnectionProfile, normalizeProfileExtras } from './connectionProfiles.mjs'
import { scanRedisKeys, getRedisKeyValue } from './redis.js'
import { runAgent, runSchemaAgent } from './agent.js'
import { assignMentionAliases } from '../shared/mentionAliases.js'
import { DEFAULT_MODEL_ID, normalizeModel } from '../shared/modelCatalog.mjs'
import { buildReportExportHtml, normalizeChartSpecs } from './reports/exportHtml.js'
import {
  COMMAND_EXPORT_FORMAT,
  COMMAND_EXPORT_VERSION,
  COMMAND_IMPORT_MAX_FILE_BYTES,
  commandScopeRecord,
  createCommandExportDocument,
  normalizeCommandName,
  previewCommandImport,
  removedCommandScopeKeys,
  sortCommands,
  validateCommandFields
} from './commands.mjs'
import { createSessionActivityTracker, duplicateSessionTabMetadata, renameSessionTab, reorderSessionTabs, sortSessionTabs, updateSessionTabPin } from './sessionTabs.mjs'
import { createScopedOperationCoordinator } from './scopedOperationCoordinator.mjs'
import { renderReportInHiddenWindow } from './reports/exportWindow.js'
import { buildRichResponseExportHtml, findTrustedRichResponse, sanitizeRichResponse } from './richResponses/index.mjs'
import {
  loadStore,
  saveStore,
  loadSessionMessages,
  loadSessionMessagesStrict,
  saveSessionMessages,
  deleteSessionMessages,
  loadConnectionContexts,
  saveConnectionContexts,
  loadSchemaPlans,
  saveSchemaPlans,
  loadSessionReports,
  loadSessionReportsStrict,
  saveSessionReports,
  getSessionReport,
  upsertSessionReport,
  deleteSessionReport,
  deleteSessionReports,
  loadSessionPins,
  loadSessionPinsStrict,
  saveSessionPins,
  deleteSessionPins
} from './store.js'

const { autoUpdater } = electronUpdater

const distribution = validateDistribution(__QUERYLOGIK_DISTRIBUTION__)
app.setName(distribution.name)
app.setPath('userData', join(app.getPath('appData'), distribution.userData))

const entry = rendererEntry(join(__dirname, '../renderer/index.html'), app.isPackaged, process.env)
const { ipcMain, protect, restrictPermissions } = createRendererSecurity(nativeIpc, entry)

const UPDATE_VERSION_CHECK_URL = distribution.updateUrl
const UPDATE_VERSION_CHECK_TIMEOUT_MS = 8000
const ERROR_REPORT_URL = distribution.reportUrl
const ERROR_REPORT_TIMEOUT_MS = 8000
const ERROR_REPORT_MAX_MESSAGE_LENGTH = 8000
const ANTHROPIC_VALIDATE_TIMEOUT_MS = 10000

let updateCheckPromise = null
let updateDownloadPromise = null
let updateState = {
  status: 'idle',
  latestVersion: null,
  error: null
}

function getAppIconPath() {
  if (app.isPackaged) return join(process.resourcesPath, 'icon.png')
  return join(__dirname, '../../build/icon.png')
}

function encryptPassword(password) {
  if (!password) return { password: '' }
  return { passwordEncrypted: encryptSecret(safeStorage, password) }
}

function decryptPassword(conn) {
  if (conn.passwordEncrypted && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(conn.passwordEncrypted, 'base64'))
    } catch { return '' }
  }
  return conn.password || ''
}

function getApiKey(store = {}) {
  if (store.apiKeyEncrypted && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(store.apiKeyEncrypted, 'base64'))
    } catch { return '' }
  }
  return store.apiKey || ''
}

function setApiKeyInStore(store, apiKey) {
  store.apiKeyEncrypted = encryptSecret(safeStorage, apiKey)
  delete store.apiKey
}

function clearApiKeyFromStore(store) {
  delete store.apiKeyEncrypted
  delete store.apiKey
}

function anthropicKeyErrorMessage(err) {
  if (err?.status === 401) return 'Invalid Anthropic API key.'
  if (err?.status === 403) return 'This Anthropic API key does not have permission to use Claude.'
  if (err?.status === 429) return 'Anthropic rate limited the validation request. Please wait and try again.'
  if (err?.status >= 500) return 'Anthropic is temporarily unavailable. Please try again later.'
  if (err?.name === 'APIConnectionTimeoutError') return 'Anthropic validation timed out. Check your connection and try again.'
  if (err?.name === 'APIConnectionError') return 'Could not reach Anthropic. Check your connection and try again.'
  return err?.message || 'Could not validate Anthropic API key.'
}

async function validateAnthropicApiKey(apiKey) {
  const client = new Anthropic({ apiKey })
  await client.models.list({ limit: 1 }, { timeout: ANTHROPIC_VALIDATE_TIMEOUT_MS })
}

function normalizeErrorMessage(value) {
  if (typeof value === 'string') return value
  if (value?.message && typeof value.message === 'string') return value.message
  return 'An unexpected error occurred.'
}

const ANTHROPIC_CHAT_SERVICE_ERROR_MESSAGE = 'Claude hit a temporary service error. QueryLogik retried once, but the request did not complete. Please try again in a moment.'
const ANTHROPIC_CHAT_SERVICE_ERROR_NO_RETRY_MESSAGE = 'Claude hit a temporary service error. Please try again in a moment.'

function isAnthropicChatServiceError(value) {
  const status = Number(value?.status)
  if (Number.isFinite(status) && status >= 500) return true

  const name = String(value?.name || '')
  const message = normalizeErrorMessage(value)
  if (name === 'APIConnectionTimeoutError') return true
  if (name === 'APIConnectionError' && /SSE Error|api_error|overloaded_error|Internal server error|Connection error/i.test(message)) return true

  return /\b5\d\d\b[\s\S]*api_error|SSE Error:[\s\S]*(api_error|overloaded_error)|"type"\s*:\s*"api_error"/i.test(message)
}

function sanitizeErrorMessage(value) {
  return normalizeErrorMessage(value)
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, '[REDACTED_API_KEY]')
    .replace(/\bQLGK-[A-Za-z0-9_-]+/g, '[REDACTED_LICENSE_KEY]')
    .replace(/\b(?:postgres(?:ql)?|redshift|mysql|rediss?):\/\/[^\s"'<>]+/gi, '[REDACTED_CONNECTION_STRING]')
    .replace(/\b(password|passwordEncrypted)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;})\]]+)/gi, '$1=[REDACTED]')
    .replace(/\b(authorization)\s*[:=]\s*(bearer\s+)?("[^"]*"|'[^']*'|[^\s,;})\]]+)/gi, '$1=[REDACTED]')
}

function sanitizeChatErrorMessage(value) {
  if (isAnthropicChatServiceError(value)) {
    return value?.querylogikAnthropicRetryAttempted === true
      ? ANTHROPIC_CHAT_SERVICE_ERROR_MESSAGE
      : ANTHROPIC_CHAT_SERVICE_ERROR_NO_RETRY_MESSAGE
  }
  return sanitizeErrorMessage(value)
}

function normalizeErrorReportPayload(payload = {}) {
  const message = typeof payload.message === 'string' ? payload.message.trim() : ''
  if (!message) return { ok: false, error: 'Error report cannot be empty.' }
  if (message.length > ERROR_REPORT_MAX_MESSAGE_LENGTH) {
    return { ok: false, error: 'Error report is too long.' }
  }

  return {
    ok: true,
    report: {
      message,
      code: typeof payload.code === 'string' && payload.code.trim()
        ? payload.code.trim().slice(0, 120)
        : 'UNKNOWN_ERROR',
      timestamp: payload.timestamp || Date.now(),
      appVersion: app.getVersion(),
      platform: process.platform
    }
  }
}

function sqliteDisplayName(filePath) {
  return basename(String(filePath || '')) || 'SQLite database'
}

function slugifyFilename(value, fallback = 'report') {
  const slug = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function validateReportHtml(html) {
  const source = String(html || '').trim()
  if (!source) return { ok: false, error: 'Report HTML is empty.' }
  const blockedPatterns = [
    { pattern: /<\s*(?:base\b|meta\b[^>]*\bhttp-equiv\b)/i, label: 'base or HTTP directive tags' },
    { pattern: /<\s*script\b/i, label: 'script tags' },
    { pattern: /<\s*(iframe|object|embed|link|form|input|button|textarea|select)\b/i, label: 'interactive or external elements' },
    { pattern: /\son[a-z]+\s*=/i, label: 'inline event handlers' },
    { pattern: /\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i, label: 'remote URLs' },
    { pattern: /url\(\s*["']?\s*(?:https?:)?\/\//i, label: 'remote CSS URLs' },
    { pattern: /@import\b/i, label: 'CSS imports' },
    { pattern: /\b(?:min-height|height)\s*:\s*(?:100|9[0-9])(?:vh|dvh|svh)\b/i, label: 'full-viewport height sections' },
    { pattern: /\bposition\s*:\s*(?:absolute|fixed|sticky)\b/i, label: 'out-of-flow positioning' },
    { pattern: /\boverflow\s*:\s*hidden\b/i, label: 'hidden overflow containers' },
    { pattern: /<\s*div\b[^>]*class\s*=\s*["'][^"']*(?:spacer|gap|blank)[^"']*["'][^>]*>\s*<\/div\s*>/i, label: 'empty spacer elements' }
  ]
  const blocked = blockedPatterns.find(({ pattern }) => pattern.test(source))
  if (blocked) {
    return {
      ok: false,
      error: `Report HTML must be static and local-only. Remove ${blocked.label} and try again.`
    }
  }
  return { ok: true, html: source }
}

function reportMetadata(report = {}) {
  return {
    id: report.id,
    sessionId: report.sessionId,
    scopeKey: report.scopeKey,
    title: report.title,
    summary: report.summary || '',
    version: report.version || 1,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    chartCount: Array.isArray(report.chartSpecs) ? report.chartSpecs.length : 0
  }
}

function stableId(prefix, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`
}

function ensureSessionResultIds(sessionId, messages) {
  let changed = false
  const normalized = (Array.isArray(messages) ? messages : []).map((message, messageIndex) => {
    const messageId = message?.id || stableId('legacy_msg', [sessionId, messageIndex, message?.role, message?.content])
    if (!message?.id) changed = true
    if (!Array.isArray(message?.content)) return { ...message, id: messageId }
    const content = message.content.map((block, blockIndex) => {
      if (!block || typeof block !== 'object' || block.id) return block
      changed = true
      return {
        ...block,
        id: stableId('legacy_block', [messageId, blockIndex, block.type, block.sql, block.config?.title])
      }
    })
    return { ...message, id: messageId, content }
  })
  return { messages: normalized, changed }
}

function pinMetadata(pin) {
  return {
    id: pin.id,
    messageId: pin.messageId,
    blockId: pin.blockId,
    kind: pin.kind,
    label: pin.label,
    detail: pin.detail || '',
    createdAt: pin.createdAt
  }
}

function findPinnableResult(messages, messageId, blockId) {
  const message = messages.find(entry => entry?.id === messageId && entry?.role === 'assistant')
  const block = Array.isArray(message?.content)
    ? message.content.find(entry => entry?.id === blockId)
    : null
  if (!block) return null
  if (block.type === 'tool_call' && block.status === 'done' && !block.redisAction &&
      Array.isArray(block.result?.columns) && Array.isArray(block.result?.rows)) {
    const rowCount = Number.isFinite(Number(block.result.rowCount))
      ? Number(block.result.rowCount)
      : block.result.rows.length
    const firstColumn = block.result.columns[0]
    return {
      kind: 'table',
      label: `${rowCount} row${rowCount === 1 ? '' : 's'} result`,
      detail: firstColumn ? `Starts with ${String(firstColumn).slice(0, 60)}` : 'SQL result'
    }
  }
  if (['chart', 'advanced_chart'].includes(block.type) && block.config && typeof block.config === 'object') {
    const type = ['bar', 'line', 'pie', 'doughnut'].includes(block.config.type) ? block.config.type : 'chart'
    return {
      kind: 'chart',
      label: String(block.config.title || `${type.charAt(0).toUpperCase()}${type.slice(1)} chart`).trim().slice(0, 80),
      detail: `${type.charAt(0).toUpperCase()}${type.slice(1)} chart`
    }
  }
  return null
}

function buildSchemaCanvasHtml({ exportTables = [], exportRelationships = [], svgWidth = 1200, svgHeight = 900, title = 'Schema' }) {
  const TABLE_HEADER_HEIGHT = 43
  const COLUMN_ROW_HEIGHT = 34
  const COLUMN_LIST_PADDING_TOP = 5
  const safeNumber = (value, fallback = 0) => {
    const number = Number(value)
    return Number.isFinite(number) ? number : fallback
  }
  const safeCssPx = (value, fallback = 0) => safeNumber(value, fallback).toFixed(2)
  const safeTables = Array.isArray(exportTables) ? exportTables.map(table => ({
    name: String(table?.name || '').slice(0, 160),
    schema: typeof table?.schema === 'string' ? table.schema.slice(0, 160) : '',
    layer: table?.layer === 'existing' ? 'existing' : 'planned',
    x: safeNumber(table?.x),
    y: safeNumber(table?.y),
    width: Math.max(180, Math.min(safeNumber(table?.width, 292), 800)),
    height: Math.max(60, Math.min(safeNumber(table?.height, 120), 4000)),
    columns: Array.isArray(table?.columns) ? table.columns.slice(0, 300).map(column => ({
      name: String(column?.name || '').slice(0, 160),
      type: String(column?.type || column?.dataType || '').slice(0, 120),
      primary: column?.primary === true,
      notNull: column?.notNull === true,
      unique: column?.unique === true,
      foreignKey: typeof column?.foreignKey === 'string' ? column.foreignKey : undefined
    })).filter(column => column.name) : []
  })).filter(table => table.name) : []
  const safeRelationships = Array.isArray(exportRelationships) ? exportRelationships.map(rel => ({
    d: String(rel?.d || ''),
    startX: safeNumber(rel?.startX),
    startY: safeNumber(rel?.startY),
    endX: safeNumber(rel?.endX),
    endY: safeNumber(rel?.endY)
  })).filter(rel => /^[MmCcLlHhVvZz0-9,.\-\s]+$/.test(rel.d)) : []

  const svgPaths = safeRelationships.map(rel => `
    <path d="${escapeHtml(rel.d)}" fill="none" stroke="rgba(18,18,22,0.3)" stroke-width="4.4" stroke-linecap="round"/>
    <path d="${escapeHtml(rel.d)}" fill="none" stroke="rgba(236,240,248,0.76)" stroke-width="1.7" stroke-linecap="round"/>
    <circle cx="${safeCssPx(rel.startX)}" cy="${safeCssPx(rel.startY)}" r="3.6" fill="#4b4b55" stroke="rgba(236,240,248,0.88)" stroke-width="1.5"/>
    <circle cx="${safeCssPx(rel.endX)}" cy="${safeCssPx(rel.endY)}" r="3.6" fill="#4b4b55" stroke="rgba(236,240,248,0.88)" stroke-width="1.5"/>
  `).join('')

  const tableDivs = safeTables.map(table => {
    const isExisting = table.layer === 'existing'
    const headerBg = isExisting ? '#202024' : '#17171a'
    const displayName = table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name
    const layerBadge = `<span style="height:17px;display:inline-flex;align-items:center;padding:0 5px;border-radius:999px;background:rgba(255,255,255,0.07);border:0.5px solid rgba(255,255,255,0.08);font-size:9px;color:rgba(255,255,255,0.62)">${isExisting ? 'DB' : 'PLAN'}</span>`

    const columnRows = table.columns.map(column => {
      const isFk = typeof column.foreignKey === 'string'
      const badges = [
        column.primary ? '<span style="font-size:10px;padding:2px 4px;border-radius:4px;background:rgba(250,204,21,0.24);color:#fde68a">PK</span>' : '',
        column.notNull ? '<span style="font-size:10px;padding:2px 4px;border-radius:4px;background:rgba(255,255,255,0.15);color:#dddde3">NN</span>' : '',
        column.unique ? '<span style="font-size:10px;padding:2px 4px;border-radius:4px;background:rgba(255,255,255,0.15);color:#dddde3">UQ</span>' : ''
      ].join('')
      const fkBadge = isFk
        ? '<span style="height:16px;display:inline-flex;align-items:center;padding:0 4px;border-radius:4px;background:rgba(129,140,248,0.18);color:#c7d2fe;font-size:9px;font-weight:750">FK</span>'
        : ''

      return `
        <div style="min-height:${COLUMN_ROW_HEIGHT}px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;gap:12px;font-size:14px;background:${isFk ? 'rgba(99,102,241,0.055)' : 'transparent'};border-left:2px solid transparent">
          <div style="min-width:0;display:flex;align-items:center;gap:6px">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${column.primary ? 700 : 400};color:${column.primary ? '#f3f3f5' : 'inherit'}">${escapeHtml(column.name)}</span>
            ${fkBadge}
          </div>
          <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;color:#b8b8c0">
            <span style="font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(column.type)}</span>
            ${badges}
          </div>
        </div>`
    }).join('')

    return `
      <div style="position:absolute;left:${safeCssPx(table.x)}px;top:${safeCssPx(table.y)}px;width:${safeCssPx(table.width)}px;min-height:${safeCssPx(table.height)}px;border-radius:7px;overflow:hidden;background:#383840;box-shadow:0 16px 34px rgba(0,0,0,0.23);color:#d7d7de;outline:1px solid rgba(255,255,255,0.055)">
        <div style="height:${TABLE_HEADER_HEIGHT}px;background:${headerBg};color:#fff;padding:0 15px;display:flex;align-items:center;justify-content:space-between;gap:10px">
          <span style="font-size:16px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(displayName)}</span>
          ${layerBadge}
        </div>
        <div style="padding:${COLUMN_LIST_PADDING_TOP}px 0 8px">
          ${columnRows}
        </div>
      </div>`
  }).join('')

  const dotGrid = [
    'linear-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)',
    'linear-gradient(90deg, rgba(255,255,255,0.09) 1px, transparent 1px)',
    'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)',
    'linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)'
  ].join(', ')
  const width = Math.max(400, Math.min(Math.ceil(safeNumber(svgWidth, 1200)), 8000))
  const height = Math.max(300, Math.min(Math.ceil(safeNumber(svgHeight, 900)), 8000))

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: ${width}px;
      height: ${height}px;
      background-color: #4e4e58;
      background-image: ${dotGrid};
      background-size: 200px 200px, 200px 200px, 40px 40px, 40px 40px;
      position: relative;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    }
  </style>
</head>
<body>
  <svg style="position:absolute;inset:0;pointer-events:none;z-index:0" width="${width}" height="${height}">
    ${svgPaths}
  </svg>
  <div style="position:absolute;inset:0;z-index:1">
    ${tableDivs}
  </div>
</body>
</html>`
}

function tableLabel(table = {}) {
  return table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name
}

function schemaObjectLabel(table = {}) {
  if (table.type === 'materialized_view') return 'Materialized view'
  if (table.type === 'view') return 'View'
  return 'Table'
}

function buildTaggedTableContext(message, schemaTree) {
  const mentions = [...new Set((message.match(/@([\w.-]+)/g) || []).map(m => m.slice(1).toLowerCase()))]
  if (!mentions.length) return message

  if (activeIsGroup) {
    const details = []
    const ambiguous = []
    for (const mention of mentions) {
      const [dbLabel, tableLabelPart] = mention.includes('.') ? mention.split(/\.(.+)/) : [null, mention]
      const matches = []
      for (const db of schemaTree || []) {
        const dbMatches = !dbLabel ||
          db.name.toLowerCase() === dbLabel ||
          db.id.toLowerCase() === dbLabel ||
          db.mentionAlias?.toLowerCase() === dbLabel
        if (!dbMatches) continue
        for (const table of db.schemaTree || []) {
          const label = tableLabel(table).toLowerCase()
          if (table.name.toLowerCase() === tableLabelPart || label === tableLabelPart) {
            matches.push({ db, table })
          }
        }
      }
      if (matches.length > 1 && !dbLabel) {
        ambiguous.push(mention)
        continue
      }
      for (const { db, table } of matches) {
        const cols = (table.columns || []).map(c => `  ${c.name} ${c.dataType}${c.nullable ? '' : ' NOT NULL'}`).join('\n')
        details.push(`Database ${db.name} (${db.id}, type: ${db.dbType || 'postgres'})\n${schemaObjectLabel(table)} ${tableLabel(table)}:\n${cols || '  (no columns)'}`)
      }
    }
    if (!details.length && !ambiguous.length) return message
    const ambiguousNote = ambiguous.length
      ? `\n\nAmbiguous table mentions ignored because multiple grouped databases match: ${ambiguous.map(m => `@${m}`).join(', ')}. Use @database-alias.table.`
      : ''
    return `${message}\n\n[Tagged table schemas for reference:\n${details.join('\n\n')}${ambiguousNote}]`
  }

  const matched = (schemaTree || []).filter(t => mentions.includes(t.name.toLowerCase()))
  if (!matched.length) return message
  const details = matched.map(t => {
    const cols = (t.columns || []).map(c => `  ${c.name} ${c.dataType}${c.nullable ? '' : ' NOT NULL'}`).join('\n')
    return `${schemaObjectLabel(t)} ${tableLabel(t)}:\n${cols || '  (no columns)'}`
  }).join('\n\n')
  return `${message}\n\n[Tagged table schemas for reference:\n${details}]`
}

function buildTimestampedMessage(message) {
  const timestamp = new Date().toLocaleString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'short'
  })
  return `[Current local time: ${timestamp}]\n\n${message}`
}

function parseVersionSegments(version) {
  const text = String(version || '').trim()
  if (!/^\d+\.\d+\.\d+$/.test(text)) {
    throw new Error(`Invalid version response: ${text || '(empty)'}`)
  }
  return text.split('.').map(segment => Number.parseInt(segment, 10))
}

function compareVersionStrings(left, right) {
  const leftSegments = parseVersionSegments(left)
  const rightSegments = parseVersionSegments(right)
  for (let i = 0; i < 3; i += 1) {
    if (leftSegments[i] > rightSegments[i]) return 1
    if (leftSegments[i] < rightSegments[i]) return -1
  }
  return 0
}

function getPublicUpdateState() {
  return {
    ...updateState,
    currentVersion: app.getVersion(),
    edition: distribution.edition,
    canCheckForUpdates: distribution.managedServices,
    canInstallUpdates: updateCapability(distribution, app.isPackaged),
    isPackaged: app.isPackaged,
    canResizeForRecording: !app.isPackaged
  }
}

function setUpdateState(patch) {
  if (updateState.status === 'ready' && patch.status && patch.status !== 'ready') return
  updateState = { ...updateState, ...patch }
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('app:updateStatus', getPublicUpdateState())
  }
}

async function fetchLatestAvailableVersion() {
  if (!distribution.managedServices) throw new Error('Community updates are manual.')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), UPDATE_VERSION_CHECK_TIMEOUT_MS)
  try {
    const response = await fetch(UPDATE_VERSION_CHECK_URL, { redirect: 'error', signal: controller.signal })
    if (!response.ok) throw new Error(`Version check failed with HTTP ${response.status}`)
    const latestVersion = (await response.text()).trim()
    parseVersionSegments(latestVersion)
    return latestVersion
  } finally {
    clearTimeout(timeout)
  }
}

async function checkForAvailableUpdate() {
  if (!distribution.managedServices) {
    setUpdateState({ status: 'disabled', latestVersion: null, error: null })
    return getPublicUpdateState()
  }
  if (!app.isPackaged) {
    setUpdateState({ status: 'up-to-date', latestVersion: app.getVersion(), error: null })
    return getPublicUpdateState()
  }
  if (updateState.status === 'available' || updateState.status === 'downloading' || updateState.status === 'ready') {
    return getPublicUpdateState()
  }
  if (updateCheckPromise) return updateCheckPromise

  updateCheckPromise = (async () => {
    try {
      setUpdateState({ status: 'checking', error: null })
      const latestVersion = await fetchLatestAvailableVersion()
      if (compareVersionStrings(latestVersion, app.getVersion()) > 0) {
        setUpdateState({ status: 'available', latestVersion, error: null })
      } else {
        setUpdateState({ status: 'up-to-date', latestVersion, error: null })
      }
      return getPublicUpdateState()
    } catch (err) {
      setUpdateState({ status: 'check-failed', error: err.message || 'Update check failed.' })
      return getPublicUpdateState()
    } finally {
      updateCheckPromise = null
    }
  })()

  return updateCheckPromise
}

async function previewUpdateBanner() {
  if (!distribution.managedServices) return { ok: false, error: 'Community updates are manual.' }
  if (app.isPackaged) return { ok: false, error: 'Update preview is only available in development.' }
  setUpdateState({ status: 'available', latestVersion: app.getVersion(), error: null })
  return { ok: true, status: getPublicUpdateState() }
}

async function downloadAndInstallUpdate() {
  if (!updateCapability(distribution, app.isPackaged)) return { ok: false, error: 'Updates are disabled for this build.' }
  if (!app.isPackaged) return { ok: false, error: 'Updates are disabled in development.' }
  if (updateDownloadPromise) return updateDownloadPromise

  updateDownloadPromise = (async () => {
    try {
      if (updateState.status !== 'available' && updateState.status !== 'ready') {
        const checked = await checkForAvailableUpdate()
        if (checked.status !== 'available' && checked.status !== 'ready') {
          return { ok: false, error: 'No update is available.' }
        }
      }
      if (updateState.status === 'ready') {
        setTimeout(() => autoUpdater.quitAndInstall(false, true), 100)
        return { ok: true }
      }

      setUpdateState({ status: 'downloading', error: null })
      await autoUpdater.checkForUpdates()
      await autoUpdater.downloadUpdate()
      setUpdateState({ status: 'ready', error: null })
      setTimeout(() => autoUpdater.quitAndInstall(false, true), 100)
      return { ok: true }
    } catch (err) {
      setUpdateState({ status: 'download-failed', error: err.message || 'Update download failed.' })
      return { ok: false, error: err.message || 'Update download failed.' }
    } finally {
      updateDownloadPromise = null
    }
  })()

  return updateDownloadPromise
}

// Active DB client. Single sessions use activeClient; grouped sessions also
// populate activeClients so the agent can route each query to one member DB.
let activeClient = null
let activeClients = new Map()
let activeClientDbTypes = new Map()
let activeGroupMembers = []
let activeIsGroup = false
let activeSchema = ''
let activeSchemaTree = []
let activeConnKey = null
let activeDbType = 'postgres'
let activeAbortController = null
const activeChatSessions = createSessionActivityTracker()
const duplicatingChatSessionIds = new Set()
let activeSchemaAbortController = null
let activeRawQueryClient = null
let handlingConnectionLost = false
let activeConnectionGeneration = 0
let activeConnectionIntent = 0
const reconnectCoordinator = createScopedOperationCoordinator()

const DB_DISCONNECTED_ERROR = 'Database disconnected. Reconnect to continue.'
function beginActiveChatSession(sessionId) {
  activeChatSessions.begin(sessionId)
}

function endActiveChatSession(sessionId) {
  activeChatSessions.end(sessionId)
}

function isChatSessionActive(sessionId) {
  return activeChatSessions.isActive(sessionId)
}

function connectionKey(credentials = {}) {
  if (credentials.dbType === 'd1') return `d1://${credentials.accountId}/${credentials.databaseId}`
  if (credentials.dbType === 'sqlite') {
    return `sqlite://${credentials.filePath || ''}`
  }
  if (credentials.dbType === 'redis') {
    return `redis:${credentials.host || 'localhost'}:${credentials.port || 6379}/${credentials.database || 0}`
  }
  const host = credentials.host || ''
  const defaultPort = credentials.dbType === 'mysql' ? 3306 : 5432
  const port = credentials.port || defaultPort
  const database = credentials.database || ''
  return `${host}:${port}/${database}`
}

function groupScopeKey(id) {
  return id ? `group:${id}` : null
}

function sessionBelongsToScope(session, scopeKey) {
  return Boolean(session && scopeKey && session.scopeKey === scopeKey)
}

function sanitizeCopiedSessionMessages(messages) {
  if (!Array.isArray(messages)) return []
  return messages
    .filter(message => message && (message.role === 'user' || message.role === 'assistant'))
    .map(message => {
      if (message.role === 'user') {
        return { ...message }
      }

      if (!Array.isArray(message.content)) {
        return { ...message }
      }

      const content = []
      for (const block of message.content) {
        if (!block || typeof block !== 'object') continue
        if (block.type === 'report') {
          const reportTitle = block.title ? ` "${block.title}"` : ''
          const reportSummary = block.summary ? ` ${block.summary}` : ''
          content.push({
            type: 'text',
            content: `Report summary from original chat${reportTitle}.${reportSummary}`.trim()
          })
          continue
        }
        if (block.type === 'rich_response') {
          const validation = sanitizeRichResponse(block)
          if (validation.ok) content.push({ ...JSON.parse(JSON.stringify(block)), ...validation.value })
          continue
        }
        if (block.type === 'chart_reference' && typeof block.chartId === 'string') {
          content.push({ id: block.id, type: 'chart_reference', chartId: block.chartId })
          continue
        }
        if (block.type === 'advanced_chart') {
          content.push({ ...JSON.parse(JSON.stringify(block)), config: normalizeAdvancedChart(block.config) })
          continue
        }
        if (block.type === 'text' || block.type === 'tool_call' || block.type === 'chart') {
          content.push(JSON.parse(JSON.stringify(block)))
        }
      }

      return { ...message, content }
    })
}

function validateCopyToGroupTarget(store, sourceScopeKey, targetGroupId) {
  if (!targetGroupId) return { ok: false, error: 'Target group is required' }
  const savedConnections = store.savedConnections || []
  const targetGroup = savedConnections.find(conn => conn.id === targetGroupId && conn.type === 'group')
  if (!targetGroup) return { ok: false, error: 'Target group not found' }

  const targetScopeKey = groupScopeKey(targetGroupId)
  if (sourceScopeKey === targetScopeKey) {
    return { ok: false, error: 'Choose a different group to copy this chat into' }
  }

  if (!sourceScopeKey?.startsWith('connection:')) {
    return { ok: false, error: 'Source scope is not valid for copying to a group' }
  }

  const sourceConnectionId = sourceScopeKey.slice('connection:'.length)
  if (!Array.isArray(targetGroup.connections) || !targetGroup.connections.includes(sourceConnectionId)) {
    return { ok: false, error: 'This group does not include the source database' }
  }

  return { ok: true, targetGroup, targetScopeKey }
}

function buildCredentialsForSavedConnection(conn = {}) {
  if (conn.type === 'd1') return { accountId: conn.accountId, databaseId: conn.databaseId, password: decryptPassword(conn), dbType: 'd1' }
  if (conn.type === 'sqlite') {
    return {
      filePath: conn.filePath,
      dbType: 'sqlite',
      connectionId: conn.id
    }
  }

  const password = decryptPassword(conn)
  const credentials = {
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user: conn.user,
    password,
    ssl: conn.ssl,
    sslVerify: conn.sslVerify,
    dbType: conn.type || 'postgres'
  }

  if (conn.connectionStringMode && conn.connectionString) {
    try {
      const url = new URL(conn.connectionString)
      url.hostname = conn.host || url.hostname || 'localhost'
      url.port = String(conn.port || url.port || (conn.type === 'redis' ? '6379' : conn.type === 'mysql' ? '3306' : conn.type === 'redshift' ? '5439' : '5432'))
      url.pathname = `/${conn.database || url.pathname.replace(/^\//, '') || ''}`
      url.username = conn.user || ''
      url.password = password || ''
      return { ...credentials, connectionString: url.toString() }
    } catch {
      return credentials
    }
  }

  return credentials
}

function resetActiveConnectionState() {
  activeClient = null
  activeClients.clear()
  activeClientDbTypes.clear()
  activeGroupMembers = []
  activeIsGroup = false
  activeSchema = ''
  activeSchemaTree = []
  activeConnKey = null
  activeDbType = 'postgres'
  activeRawQueryClient = null
}

function getDbUnavailableError() {
  if (!activeClient && activeConnKey) return DB_DISCONNECTED_ERROR
  if (!activeClient) return 'No database connected'
  return null
}

function broadcastConnectionLost() {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('db:connectionLost')
  }
}

function isActiveDbClient(client) {
  if (!client) return false
  if (activeClient === client) return true
  for (const active of activeClients.values()) {
    if (active === client) return true
  }
  return false
}

function isConnectionLostError(err) {
  const code = String(err?.code || '')
  const message = String(err?.message || '')
  const name = String(err?.name || '')
  const source = `${code}\n${name}\n${message}`
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|PROTOCOL_CONNECTION_LOST|Connection terminated|Connection lost|server closed the connection unexpectedly|Client has encountered a connection error|closed the connection|Can't add new command when connection is in closed state|read ECONNRESET|write EPIPE/i.test(source)
}

function nextConnectionGeneration() {
  activeConnectionGeneration += 1
  return activeConnectionGeneration
}

function wireDbClient(client, generation) {
  attachClientErrorHandler(client, (err) => handleDbClientLost(client, generation, err))
}

async function teardownDbClients() {
  nextConnectionGeneration()
  const clients = new Set()
  if (activeClient) clients.add(activeClient)
  for (const client of activeClients.values()) {
    if (client) clients.add(client)
  }
  activeClient = null
  activeClients.clear()
  activeClientDbTypes.clear()
  for (const client of clients) {
    try { await disconnectFromDb(client) } catch {}
  }
}

async function handleDbClientLost(client, generation) {
  if (handlingConnectionLost || !activeClient) return
  if (generation !== activeConnectionGeneration || !isActiveDbClient(client)) return
  handlingConnectionLost = true
  try {
    const closing = teardownDbClients()
    const lostGeneration = activeConnectionGeneration
    await closing
    if (lostGeneration === activeConnectionGeneration && activeConnKey) broadcastConnectionLost()
  } finally {
    handlingConnectionLost = false
  }
}

async function handleConnectionLostIfNeeded(err, client) {
  if (!isConnectionLostError(err) || !client) return false
  await handleDbClientLost(client, activeConnectionGeneration)
  return true
}

async function connectSingleClient(credentials) {
  const generation = nextConnectionGeneration()
  let client = null
  try {
    client = await connectToDb(credentials)
    wireDbClient(client, generation)
    const dbType = credentials.dbType || 'postgres'
    const schema = await getSchema(client, dbType)
    const schemaTree = await getSchemaTree(client, dbType)
    if (generation !== activeConnectionGeneration) {
      throw new Error('Connection attempt was superseded')
    }

    activeClient = client
    activeSchema = schema
    activeSchemaTree = schemaTree
    activeDbType = dbType
    activeIsGroup = false
    activeGroupMembers = []
    activeClients.clear()
    activeClientDbTypes.clear()
    return { schema, schemaTree }
  } catch (err) {
    if (client) {
      try { await disconnectFromDb(client) } catch {}
    }
    throw err
  }
}

async function establishGroupConnection(groupId) {
  const generation = nextConnectionGeneration()
  const store = await loadStore()
  const group = (store.savedConnections || []).find(c => c.id === groupId && c.type === 'group')
  if (!group) throw new Error('Group not found')

  const memberIds = group.connections || []
  if (memberIds.length < 2) throw new Error('Group must have at least 2 connections')

  const members = []
  const connectedClients = new Map()
  const connectedClientDbTypes = new Map()
  const singleConns = (store.savedConnections || []).filter(c => c.type !== 'group')

  try {
    for (const memberId of memberIds) {
      const conn = singleConns.find(c => c.id === memberId)
      if (!conn) throw new Error(`Group member connection not found: ${memberId}`)
      if (conn.type === 'redis') throw new Error('Redis connections cannot be added to connection groups.')
      const credentials = buildCredentialsForSavedConnection(conn)
      const client = await connectToDb(credentials)
      connectedClients.set(memberId, client)
      wireDbClient(client, generation)
      const dbType = credentials.dbType || 'postgres'
      const schema = await getSchema(client, dbType)
      const schemaTree = await getSchemaTree(client, dbType)
      connectedClientDbTypes.set(memberId, dbType)
      members.push({
        id: memberId,
        name: conn.name || (dbType === 'sqlite' ? sqliteDisplayName(conn.filePath) : `${conn.host}/${conn.database}`),
        dbType,
        schema,
        schemaTree
      })
    }
  } catch (err) {
    for (const client of connectedClients.values()) {
      try { await disconnectFromDb(client) } catch {}
    }
    throw err
  }

  if (members.length !== memberIds.length) throw new Error('Could not connect to every member database')
  const aliasedMembers = assignMentionAliases(members)
  if (generation !== activeConnectionGeneration) {
    for (const client of connectedClients.values()) {
      try { await disconnectFromDb(client) } catch {}
    }
    throw new Error('Connection attempt was superseded')
  }

  activeClients.clear()
  activeClientDbTypes.clear()
  for (const [memberId, client] of connectedClients) activeClients.set(memberId, client)
  for (const [memberId, dbType] of connectedClientDbTypes) activeClientDbTypes.set(memberId, dbType)
  activeClient = activeClients.get(aliasedMembers[0].id)
  activeSchema = aliasedMembers.map(m => `-- Database: ${m.name} (id: ${m.id}, type: ${m.dbType})\n${m.schema}`).join('\n\n')
  activeSchemaTree = aliasedMembers.map(m => ({ id: m.id, name: m.name, mentionAlias: m.mentionAlias, dbType: m.dbType, schemaTree: m.schemaTree || [] }))
  activeConnKey = groupScopeKey(groupId)
  activeDbType = 'group'
  activeGroupMembers = aliasedMembers
  activeIsGroup = true

  return {
    groupId,
    groupName: group.name,
    members: aliasedMembers.map(m => ({ id: m.id, name: m.name, mentionAlias: m.mentionAlias, dbType: m.dbType, schema: m.schema, schemaTree: m.schemaTree }))
  }
}

async function disconnectActiveClients() {
  activeConnectionIntent += 1
  const closing = teardownDbClients()
  resetActiveConnectionState()
  activeAbortController?.abort()
  await closing
}

function createWindow() {
  const iconPath = getAppIconPath()
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    icon: iconPath,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  protect(win.webContents)
  win.loadURL(entry)

  return win
}

app.whenReady().then(() => {
  restrictPermissions(electronSession.defaultSession)
  if (distribution.managedServices) {
    autoUpdater.autoDownload = false
    autoUpdater.on('update-downloaded', () => {
      setUpdateState({ status: 'ready', error: null })
    })
    autoUpdater.on('error', err => {
      if (updateState.status !== 'ready') {
        setUpdateState({ status: 'download-failed', error: err.message || 'Updater failed.' })
      }
    })
  }
  createWindow()
  checkForAvailableUpdate().catch(() => {})
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (activeClient) disconnectFromDb(activeClient)
  for (const client of activeClients.values()) {
    if (client !== activeClient) {
      try { disconnectFromDb(client) } catch {}
    }
  }
  if (process.platform !== 'darwin') app.quit()
})

// ── DB ──────────────────────────────────────────────────────────────────────

ipcMain.handle('dialog:openSqliteFile', async (event) => {
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showOpenDialog(parentWindow, {
    title: 'Open SQLite Database',
    filters: [
      { name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] },
      { name: 'All Files', extensions: ['*'] }
    ],
    properties: ['openFile']
  })
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
  return { ok: true, filePath: result.filePaths[0] }
})

ipcMain.handle('dialog:createSqliteFile', async (event) => {
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showSaveDialog(parentWindow, {
    title: 'Create SQLite Database',
    defaultPath: 'database.db',
    filters: [
      { name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }
    ]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  const filePath = extname(result.filePath) ? result.filePath : `${result.filePath}.db`
  return { ok: true, filePath }
})

ipcMain.handle('d1:openHelp', async (_, field) => {
  if (!Object.hasOwn(D1_HELP, field)) return { ok: false }
  try { await shell.openExternal(D1_HELP[field].url); return { ok: true } }
  catch { return { ok: false, error: 'Could not open your browser.' } }
})

ipcMain.handle('db:test', async (_, credentials) => {
  if (isDevProfileRequest(credentials)) return { ok: false, error: 'This development demo is for testing profile downloads only. No database is connected.' }
  let client = null
  try {
    // Raw connection strings are acceptable here because this test path is ephemeral
    // and never persists the provided credentials.
    client = await connectToDb(credentials)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  } finally {
    if (client) disconnectFromDb(client)
  }
})

ipcMain.handle('db:connect', async (_, credentials) => {
  if (isDevProfileRequest(credentials)) return { ok: false, error: 'This development demo is for testing profile downloads only. No database is connected.' }
  try {
    const closing = disconnectActiveClients()
    const generation = activeConnectionGeneration
    await closing
    if (generation !== activeConnectionGeneration) throw new Error('Connection attempt was superseded')
    const { schema, schemaTree } = await connectSingleClient(credentials)
    activeConnKey = connectionKey(credentials)
    return { ok: true, schema, schemaTree, dbType: activeDbType }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('db:disconnect', async () => {
  await disconnectActiveClients()
  return { ok: true }
})

ipcMain.handle('db:reconnect', async () => {
  const scopeKey = activeConnKey
  if (!scopeKey) return { ok: false, error: 'Nothing to reconnect' }

  const requestedGeneration = activeConnectionGeneration
  return reconnectCoordinator.run(`${scopeKey}:${activeConnectionIntent}`, async () => {
    const assertCurrent = (generation) => {
      if (activeConnKey !== scopeKey || activeConnectionGeneration !== generation) throw new Error('Connection attempt was superseded')
    }
    try {
      assertCurrent(requestedGeneration)
      if (scopeKey.startsWith('group:')) {
        const groupId = scopeKey.slice('group:'.length)
        const closing = teardownDbClients()
        const generation = activeConnectionGeneration
        await closing
        assertCurrent(generation)
        const result = await establishGroupConnection(groupId)
        return { ok: true, isGroup: true, ...result }
      }

      if (scopeKey.startsWith('connection:')) {
        const connId = scopeKey.slice('connection:'.length)
        const store = await loadStore()
        const conn = (store.savedConnections || []).find(c => c.id === connId && c.type !== 'group')
        if (!conn) return { ok: false, error: 'Saved connection not found' }
        assertCurrent(requestedGeneration)
        const closing = teardownDbClients()
        const generation = activeConnectionGeneration
        await closing
        assertCurrent(generation)
        const credentials = buildCredentialsForSavedConnection(conn)
        const { schema, schemaTree } = await connectSingleClient(credentials)
        return { ok: true, schema, schemaTree, dbType: activeDbType }
      }

      return { ok: false, error: 'Unknown connection scope' }
    } catch (err) {
      // Connection builders clean up only the clients they opened. Do not tear
      // down global state here: a newer scope may already have connected.
      return { ok: false, error: err.message }
    }
  })
})

ipcMain.handle('activeScope:set', async (_, scopeKey) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  if (!scopeKey || typeof scopeKey !== 'string') return { ok: false, error: 'Scope key is required' }
  activeConnKey = scopeKey
  return { ok: true }
})

ipcMain.handle('db:connectGroup', async (_, groupId) => {
  try {
    const closing = disconnectActiveClients()
    const generation = activeConnectionGeneration
    await closing
    if (generation !== activeConnectionGeneration) throw new Error('Connection attempt was superseded')
    const result = await establishGroupConnection(groupId)
    return { ok: true, isGroup: true, ...result }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('redis:keys', async (_, { pattern = '*', count = 200 } = {}) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  if (activeIsGroup || activeDbType !== 'redis') return { ok: false, error: 'Redis key scanning is only available for Redis connections.' }
  const client = activeClient
  try {
    const result = await scanRedisKeys(client, pattern, count)
    return { ok: true, ...result }
  } catch (err) {
    await handleConnectionLostIfNeeded(err, client)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('redis:get', async (_, key) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  if (activeIsGroup || activeDbType !== 'redis') return { ok: false, error: 'Redis key inspection is only available for Redis connections.' }
  const client = activeClient
  try {
    const result = await getRedisKeyValue(client, key)
    return { ok: true, ...result }
  } catch (err) {
    await handleConnectionLostIfNeeded(err, client)
    return { ok: false, error: err.message }
  }
})

// ── Sessions ─────────────────────────────────────────────────────────────────

ipcMain.handle('sessions:list', async (_, scopeKey) => {
  const store = await loadStore()
  if (!scopeKey) return []
  return sortSessionTabs((store.sessions || []).filter(session => sessionBelongsToScope(session, scopeKey)))
})

ipcMain.handle('sessions:create', async (_, { title, scopeKey }) => {
  if (!scopeKey) return { ok: false, error: 'Scope key is required' }
  const store = await loadStore()
  const session = {
    id: Date.now().toString(),
    scopeKey,
    title: title || 'New session',
    createdAt: new Date().toISOString()
  }
  store.sessions = [session, ...(store.sessions || [])]
  await saveStore(store)
  return session
})

ipcMain.handle('sessions:rename', async (_, { sessionId, scopeKey, title } = {}) => {
  const store = await loadStore()
  const result = renameSessionTab(store.sessions || [], { sessionId, scopeKey, title })
  if (!result.ok) return result
  store.sessions = result.sessions
  await saveStore(store)
  return { ok: true, session: result.session, sessions: result.scopedSessions }
})

ipcMain.handle('sessions:duplicate', async (_, { sessionId, scopeKey } = {}) => {
  if (isChatSessionActive(sessionId)) {
    return { ok: false, error: 'Wait for this chat to finish before duplicating it.' }
  }
  if (duplicatingChatSessionIds.has(sessionId)) {
    return { ok: false, error: 'This chat is already being duplicated.' }
  }
  duplicatingChatSessionIds.add(sessionId)

  try {
    const store = await loadStore()
    const previousSessions = store.sessions || []
    const result = duplicateSessionTabMetadata(store.sessions || [], {
      sessionId,
      scopeKey,
      newSessionId: randomUUID(),
      now: new Date().toISOString()
    })
    if (!result.ok) return result

    const duplicateId = result.session.id
    try {
      const normalized = ensureSessionResultIds(sessionId, await loadSessionMessagesStrict(sessionId))
      if (normalized.changed) await saveSessionMessages(sessionId, normalized.messages)
      const sourceReports = await loadSessionReportsStrict(sessionId)
      const sourcePins = await loadSessionPinsStrict(sessionId)
      if (isChatSessionActive(sessionId)) {
        return { ok: false, error: 'Wait for this chat to finish before duplicating it.' }
      }

      const duplicateMessages = JSON.parse(JSON.stringify(normalized.messages))
      const duplicateReports = sourceReports.map(report => ({
        ...JSON.parse(JSON.stringify(report)),
        sessionId: duplicateId,
        scopeKey
      }))
      const duplicatePins = sourcePins.map(pin => ({
        ...JSON.parse(JSON.stringify(pin)),
        id: `pin_${randomUUID()}`,
        sessionId: duplicateId,
        scopeKey
      }))

      await saveSessionMessages(duplicateId, duplicateMessages)
      if (duplicateReports.length > 0) await saveSessionReports(duplicateId, duplicateReports)
      if (duplicatePins.length > 0) await saveSessionPins(duplicateId, duplicatePins)
      store.sessions = result.sessions
      await saveStore(store)
      return { ok: true, session: result.session, sessions: result.scopedSessions }
    } catch (error) {
      store.sessions = previousSessions
      await Promise.allSettled([
        deleteSessionMessages(duplicateId),
        deleteSessionReports(duplicateId),
        deleteSessionPins(duplicateId)
      ])
      try { await saveStore(store) } catch {}
      return { ok: false, error: error?.message || 'Could not duplicate chat.' }
    }
  } finally {
    duplicatingChatSessionIds.delete(sessionId)
  }
})

ipcMain.handle('sessions:copyToGroup', async (_, { sessionId, sourceScopeKey, targetGroupId } = {}) => {
  if (!sessionId) return { ok: false, error: 'Session is required' }
  if (!sourceScopeKey) return { ok: false, error: 'Source scope is required' }

  const store = await loadStore()
  const sourceSession = (store.sessions || []).find(s => s.id === sessionId)
  if (!sessionBelongsToScope(sourceSession, sourceScopeKey)) {
    return { ok: false, error: 'Source session not found for this connection' }
  }

  const target = validateCopyToGroupTarget(store, sourceScopeKey, targetGroupId)
  if (!target.ok) return { ok: false, error: target.error }

  const now = new Date().toISOString()
  const newSession = {
    id: randomUUID(),
    scopeKey: target.targetScopeKey,
    title: sourceSession.title || 'Copied chat',
    createdAt: now,
    copiedFromSessionId: sessionId,
    copiedFromScopeKey: sourceScopeKey
  }

  store.sessions = [newSession, ...(store.sessions || [])]
  await saveStore(store)

  const sourceMessages = await loadSessionMessages(sessionId)
  await saveSessionMessages(newSession.id, sanitizeCopiedSessionMessages(sourceMessages))

  return { ok: true, session: newSession }
})

ipcMain.handle('sessions:messages', async (_, sessionId, scopeKey) => {
  const store = await loadStore()
  const session = (store.sessions || []).find(s => s.id === sessionId)
  if (!sessionBelongsToScope(session, scopeKey)) return []
  const loaded = await loadSessionMessages(sessionId)
  const normalized = ensureSessionResultIds(sessionId, loaded)
  if (normalized.changed) await saveSessionMessages(sessionId, normalized.messages)
  return normalized.messages
})

ipcMain.handle('sessions:exportTranscriptPdf', async (event, { sessionId, scopeKey } = {}) => {
  if (app.isPackaged) return { ok: false, error: 'Transcript export is only available in development.' }
  const store = await loadStore()
  const session = (store.sessions || []).find(entry => entry.id === sessionId)
  if (!sessionBelongsToScope(session, scopeKey)) return { ok: false, error: 'Session not found for this connection.' }
  if (isChatSessionActive(sessionId)) return { ok: false, error: 'Wait for the response to finish before exporting the transcript.' }

  // Capture the saved chat before opening the dialog, independent of subsequent tab changes.
  const [messages, reports] = await Promise.all([
    loadSessionMessagesStrict(sessionId), loadSessionReportsStrict(sessionId)
  ])
  const html = buildTranscriptExportHtml({ session, messages, reports, appVersion: app.getVersion() })
  const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Export complete chat transcript',
    defaultPath: `${slugifyFilename(session.title, 'chat')}-transcript.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  let win
  try {
    win = await renderReportInHiddenWindow(html)
    await win.webContents.executeJavaScript('Promise.all(Array.from(document.images, image => image.decode().catch(() => {})))')
    const bytes = await win.webContents.printToPDF({
      printBackground: true, pageSize: 'A4', preferCSSPageSize: true,
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;color:#64748b;width:100%;text-align:center">QueryLogik transcript - <span class="pageNumber"></span> / <span class="totalPages"></span></div>'
    })
    await writeFile(result.filePath, bytes)
    return { ok: true, filePath: result.filePath }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
})

ipcMain.handle('sessions:delete', async (_, sessionId, scopeKey) => {
  const store = await loadStore()
  const session = (store.sessions || []).find(s => s.id === sessionId)
  if (!sessionBelongsToScope(session, scopeKey)) return { ok: false, error: 'Session not found for this connection' }
  store.sessions = (store.sessions || []).filter(s => s.id !== sessionId)
  if (store.sqlDrafts) {
    for (const connKey of Object.keys(store.sqlDrafts)) {
      delete store.sqlDrafts[connKey]?.[sessionId]
      if (store.sqlDrafts[connKey] && Object.keys(store.sqlDrafts[connKey]).length === 0) {
        delete store.sqlDrafts[connKey]
      }
    }
  }
  await deleteSessionReports(sessionId)
  await deleteSessionPins(sessionId)
  await saveStore(store)
  return { ok: true }
})

ipcMain.handle('sessions:reorder', async (_, { scopeKey, pinned, orderedSessionIds } = {}) => {
  const store = await loadStore()
  const result = reorderSessionTabs(store.sessions || [], { scopeKey, pinned, orderedSessionIds })
  if (!result.ok) return result
  store.sessions = result.sessions
  await saveStore(store)
  return { ok: true, sessions: result.scopedSessions }
})

ipcMain.handle('sessions:setPinned', async (_, { sessionId, scopeKey, pinned } = {}) => {
  const store = await loadStore()
  const result = updateSessionTabPin(store.sessions || [], { sessionId, scopeKey, pinned })
  if (!result.ok) return result
  store.sessions = result.sessions
  await saveStore(store)
  return { ok: true, sessions: result.scopedSessions }
})

// ── Reports ──────────────────────────────────────────────────────────────────

async function validateSessionScope(sessionId, scopeKey) {
  const store = await loadStore()
  const session = (store.sessions || []).find(s => s.id === sessionId)
  return sessionBelongsToScope(session, scopeKey)
}

ipcMain.handle('reports:list', async (_, sessionId, scopeKey) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return []
  const reports = await loadSessionReports(sessionId)
  return reports.map(reportMetadata)
})

ipcMain.handle('reports:get', async (_, sessionId, scopeKey, reportId) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return { ok: false, error: 'Session not found for this connection' }
  const report = await getSessionReport(sessionId, reportId)
  if (!report) return { ok: false, error: 'Report not found' }
  return { ok: true, report }
})

ipcMain.handle('reports:delete', async (_, sessionId, scopeKey, reportId) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return { ok: false, error: 'Session not found for this connection' }
  const result = await deleteSessionReport(sessionId, reportId)
  return {
    ok: result.ok,
    reports: (result.reports || []).map(reportMetadata),
    error: result.ok ? null : 'Report not found'
  }
})

ipcMain.handle('reports:updateTitle', async (_, sessionId, scopeKey, reportId, title) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return { ok: false, error: 'Session not found for this connection' }
  const report = await getSessionReport(sessionId, reportId)
  if (!report || report.scopeKey !== scopeKey) return { ok: false, error: 'Report not found' }
  const nextTitle = String(title || '').trim().slice(0, 120)
  if (!nextTitle) return { ok: false, error: 'Report title is required.' }
  const updated = {
    ...report,
    title: nextTitle,
    updatedAt: new Date().toISOString()
  }
  await upsertSessionReport(sessionId, updated)
  return { ok: true, report: updated, metadata: reportMetadata(updated) }
})

ipcMain.handle('reports:export', async (event, { sessionId, scopeKey, reportId, format }) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return { ok: false, error: 'Session not found for this connection' }
  const report = await getSessionReport(sessionId, reportId)
  if (!report) return { ok: false, error: 'Report not found' }

  const normalizedFormat = ['pdf', 'png'].includes(format) ? format : null
  if (!normalizedFormat) return { ok: false, error: 'Unsupported report export format.' }
  const filenameBase = slugifyFilename(report.title, 'querylogik-report')
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const extension = normalizedFormat
  const result = await dialog.showSaveDialog(parentWindow, {
    title: `Export ${report.title || 'report'}`,
    defaultPath: `${filenameBase}.${extension}`,
    filters: [{ name: normalizedFormat.toUpperCase(), extensions: [extension] }]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }

  const html = buildReportExportHtml(report)
  let win
  try {
    win = await renderReportInHiddenWindow(html, { width: REPORT_WIDTH })
    if (normalizedFormat === 'pdf') {
      const bytes = await win.webContents.printToPDF(REPORT_PDF_OPTIONS)
      await writeFile(result.filePath, bytes)
      return { ok: true, filePath: result.filePath }
    }

    const png = await captureReportPng(win)
    await writeFile(result.filePath, png)
    return { ok: true, filePath: result.filePath }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
})

ipcMain.handle('richResponses:export', async (event, { sessionId, scopeKey, messageId, blockId, format } = {}) => {
  if (!await validateSessionScope(sessionId, scopeKey)) {
    return { ok: false, error: 'Session not found for this connection' }
  }
  const normalizedFormat = ['pdf', 'png'].includes(format) ? format : null
  if (!normalizedFormat) return { ok: false, error: 'Unsupported rich response export format.' }
  const normalized = ensureSessionResultIds(sessionId, await loadSessionMessages(sessionId))
  if (normalized.changed) await saveSessionMessages(sessionId, normalized.messages)
  const block = findTrustedRichResponse(normalized.messages, messageId, blockId)
  if (!block) return { ok: false, error: 'Rich response not found.' }

  const extension = normalizedFormat
  const filenameBase = slugifyFilename(block.title, 'querylogik-response')
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showSaveDialog(parentWindow, {
    title: `Export ${block.title || 'rich response'}`,
    defaultPath: `${filenameBase}.${extension}`,
    filters: [{ name: normalizedFormat.toUpperCase(), extensions: [extension] }]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }

  let win
  try {
    win = await renderReportInHiddenWindow(buildRichResponseExportHtml(block))
    if (normalizedFormat === 'pdf') {
      const bytes = await win.webContents.printToPDF({
        printBackground: true,
        margins: { marginType: 'default' },
        pageSize: 'A4'
      })
      await writeFile(result.filePath, bytes)
      return { ok: true, filePath: result.filePath }
    }

    const size = await win.webContents.executeJavaScript(`({
      width: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, 720),
      height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, 320)
    })`)
    win.setContentSize(Math.min(Math.ceil(size.width), 2000), Math.min(Math.ceil(size.height), 8000))
    await new Promise(resolve => setTimeout(resolve, 100))
    const image = await win.webContents.capturePage()
    await writeFile(result.filePath, image.toPNG())
    return { ok: true, filePath: result.filePath }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
})

ipcMain.handle('charts:export', async (event, { sessionId, scopeKey, messageId, blockId, format } = {}) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return { ok: false, error: 'Chart session not found.' }
  if (!['png', 'svg'].includes(format)) return { ok: false, error: 'Unsupported chart export format.' }
  const messages = await loadSessionMessages(sessionId)
  const message = messages.find(message => message.id === messageId && message.role === 'assistant')
  const block = message?.content?.find?.(block => block.id === blockId && block.type === 'advanced_chart')
  if (!block) return { ok: false, error: 'Saved chart not found.' }
  let win
  try {
    const svg = renderAdvancedChartSvg(block.config)
    const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Export chart', defaultPath: `${slugifyFilename(block.config.title, 'chart')}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }]
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    if (format === 'svg') await writeFile(result.filePath, svg, 'utf8')
    else {
      win = await renderReportInHiddenWindow(advancedChartExportHtml(svg), { width: 1200, height: 720 })
      const image = await win.webContents.capturePage()
      await writeFile(result.filePath, image.toPNG())
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: sanitizeErrorMessage(error.message) }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
})

// ── Pinned results ───────────────────────────────────────────────────────────

ipcMain.handle('pins:list', async (_, sessionId, scopeKey) => {
  if (!await validateSessionScope(sessionId, scopeKey)) return []
  const normalized = ensureSessionResultIds(sessionId, await loadSessionMessages(sessionId))
  if (normalized.changed) await saveSessionMessages(sessionId, normalized.messages)
  const pins = await loadSessionPins(sessionId)
  const validPins = pins.filter(pin => findPinnableResult(normalized.messages, pin?.messageId, pin?.blockId))
  if (validPins.length !== pins.length) await saveSessionPins(sessionId, validPins)
  return validPins.map(pin => pinMetadata({ ...pin, ...findPinnableResult(normalized.messages, pin.messageId, pin.blockId) }))
})

ipcMain.handle('pins:create', async (_, sessionId, scopeKey, pointer = {}) => {
  if (!await validateSessionScope(sessionId, scopeKey)) {
    return { ok: false, error: 'Session not found for this connection' }
  }
  const normalized = ensureSessionResultIds(sessionId, await loadSessionMessages(sessionId))
  if (normalized.changed) await saveSessionMessages(sessionId, normalized.messages)
  const trusted = findPinnableResult(normalized.messages, pointer.messageId, pointer.blockId)
  if (!trusted) return { ok: false, error: 'This result is not available to pin.' }

  const pins = await loadSessionPins(sessionId)
  const existing = pins.find(pin => pin.messageId === pointer.messageId && pin.blockId === pointer.blockId)
  if (existing) return { ok: true, pin: pinMetadata(existing), pins: pins.map(pinMetadata) }

  const pin = {
    id: `pin_${randomUUID()}`,
    sessionId,
    scopeKey,
    messageId: pointer.messageId,
    blockId: pointer.blockId,
    ...trusted,
    createdAt: new Date().toISOString()
  }
  const next = [...pins, pin]
  await saveSessionPins(sessionId, next)
  return { ok: true, pin: pinMetadata(pin), pins: next.map(pinMetadata) }
})

ipcMain.handle('pins:delete', async (_, sessionId, scopeKey, pinId) => {
  if (!await validateSessionScope(sessionId, scopeKey)) {
    return { ok: false, error: 'Session not found for this connection' }
  }
  const pins = await loadSessionPins(sessionId)
  const next = pins.filter(pin => pin?.id !== pinId)
  if (next.length === pins.length) return { ok: false, error: 'Pinned result not found', pins: pins.map(pinMetadata) }
  await saveSessionPins(sessionId, next)
  return { ok: true, pins: next.map(pinMetadata) }
})

// ── Schema Planner ──────────────────────────────────────────────────────────

function connectionScopeFromSchemaScope(scopeKey = '') {
  return String(scopeKey || '').startsWith('schemaPlanner:')
    ? String(scopeKey).slice('schemaPlanner:'.length)
    : ''
}

function isStandaloneSchemaScope(scopeKey = '') {
  return String(scopeKey || '').startsWith('schemaPlan:')
}

function schemaPlanIdFromScope(scopeKey = '') {
  return isStandaloneSchemaScope(scopeKey)
    ? String(scopeKey).slice('schemaPlan:'.length)
    : ''
}

function normalizeStoredSchemaPlan(plan = {}) {
  const tables = Array.isArray(plan.tables)
    ? plan.tables.map(table => ({
        id: String(table.id || table.name || '').trim(),
        schema: typeof table.schema === 'string' ? table.schema.trim() : undefined,
        name: String(table.name || '').trim(),
        type: ['table', 'view', 'materialized_view'].includes(table.type) ? table.type : 'table',
        layer: table.layer === 'existing' ? 'existing' : 'planned',
        x: Number.isFinite(Number(table.x)) ? Number(table.x) : 40,
        y: Number.isFinite(Number(table.y)) ? Number(table.y) : 40,
        columns: Array.isArray(table.columns)
          ? table.columns.map(column => ({
              name: String(column.name || '').trim(),
              type: String(column.type || column.dataType || '').trim(),
              dataType: String(column.type || column.dataType || '').trim(),
              primary: column.primary === true,
              notNull: column.notNull === true || column.nullable === false,
              unique: column.unique === true,
              foreignKey: typeof column.foreignKey === 'string' ? column.foreignKey.trim() : undefined
            })).filter(column => column.name)
          : []
      })).filter(table => table.name)
    : []

  const relationships = Array.isArray(plan.relationships)
    ? plan.relationships.map(rel => ({
        from: String(rel.from || '').trim(),
        to: String(rel.to || '').trim()
      })).filter(rel => rel.from && rel.to)
    : []

  return { tables, relationships }
}

function emptySchemaPlan() {
  return { tables: [], relationships: [] }
}

function normalizeSchemaPlanRecord(record = {}, fallbackId = '') {
  const id = String(record.id || fallbackId || '').trim()
  const now = new Date().toISOString()
  const planSource = record.plan && typeof record.plan === 'object' ? record.plan : record
  return {
    id,
    name: String(record.name || 'Untitled schema plan').trim() || 'Untitled schema plan',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : now,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : (typeof record.createdAt === 'string' ? record.createdAt : now),
    plan: normalizeStoredSchemaPlan(planSource)
  }
}

function schemaPlanMetadata(record = {}) {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    tableCount: Array.isArray(record.plan?.tables) ? record.plan.tables.length : 0,
    relationshipCount: Array.isArray(record.plan?.relationships) ? record.plan.relationships.length : 0
  }
}

ipcMain.handle('schema:plans-list', async () => {
  const plans = await loadSchemaPlans()
  return Object.entries(plans)
    .filter(([, record]) => record?.id && record?.plan)
    .map(([id, record]) => schemaPlanMetadata(normalizeSchemaPlanRecord(record, id)))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
})

ipcMain.handle('schema:plan-create', async (_, name) => {
  const trimmedName = String(name || '').trim()
  if (!trimmedName) return { ok: false, error: 'Schema plan name is required' }
  const plans = await loadSchemaPlans()
  const id = randomUUID()
  const now = new Date().toISOString()
  const record = {
    id,
    name: trimmedName,
    createdAt: now,
    updatedAt: now,
    plan: emptySchemaPlan()
  }
  plans[id] = record
  await saveSchemaPlans(plans)
  return { ok: true, plan: schemaPlanMetadata(record) }
})

ipcMain.handle('schema:plan-rename', async (_, planId, name) => {
  const id = String(planId || '').trim()
  const trimmedName = String(name || '').trim()
  if (!id) return { ok: false, error: 'Schema plan id is required' }
  if (!trimmedName) return { ok: false, error: 'Schema plan name is required' }
  const plans = await loadSchemaPlans()
  const existing = plans[id]
  if (!existing?.id || !existing?.plan) return { ok: false, error: 'Schema plan not found' }
  const record = {
    ...normalizeSchemaPlanRecord(existing, id),
    name: trimmedName,
    updatedAt: new Date().toISOString()
  }
  plans[id] = record
  await saveSchemaPlans(plans)
  return { ok: true, plan: schemaPlanMetadata(record) }
})

ipcMain.handle('schema:plan-delete', async (_, planId) => {
  const id = String(planId || '').trim()
  if (!id) return { ok: false, error: 'Schema plan id is required' }
  const plans = await loadSchemaPlans()
  if (!plans[id]) return { ok: false, error: 'Schema plan not found' }
  delete plans[id]
  await saveSchemaPlans(plans)

  const scopeKey = `schemaPlan:${id}`
  const store = await loadStore()
  const before = Array.isArray(store.sessions) ? store.sessions.length : 0
  store.sessions = (store.sessions || []).filter(session => session.scopeKey !== scopeKey)
  if (store.sessions.length !== before) await saveStore(store)

  return { ok: true }
})

ipcMain.handle('schema:plan-get', async (_, connKey) => {
  if (!connKey || typeof connKey !== 'string') return null
  const plans = await loadSchemaPlans()
  const record = plans[connKey]
  if (!record) return null
  if (record?.id && record?.plan) return normalizeSchemaPlanRecord(record, connKey).plan
  return record
})

ipcMain.handle('schema:plan-save', async (_, connKey, plan) => {
  if (!connKey || typeof connKey !== 'string') return { ok: false, error: 'Connection key is required' }
  const plans = await loadSchemaPlans()
  const existing = plans[connKey]
  if (existing?.id && existing?.plan) {
    plans[connKey] = {
      ...normalizeSchemaPlanRecord(existing, connKey),
      updatedAt: new Date().toISOString(),
      plan: normalizeStoredSchemaPlan(plan)
    }
  } else {
    plans[connKey] = normalizeStoredSchemaPlan(plan)
  }
  await saveSchemaPlans(plans)
  return { ok: true }
})

ipcMain.handle('schema:export-png', async (event, { exportTables, exportRelationships, svgWidth, svgHeight, title } = {}) => {
  if (!Array.isArray(exportTables) || exportTables.length === 0) {
    return { ok: false, error: 'Canvas is empty - add tables before exporting.' }
  }

  const exportWidth = Math.max(400, Math.min(Math.ceil(Number(svgWidth) || 1200), 8000))
  const exportHeight = Math.max(300, Math.min(Math.ceil(Number(svgHeight) || 900), 8000))
  const safeTitle = String(title || 'Schema').slice(0, 120)
  const filenameBase = slugifyFilename(safeTitle, 'schema-plan')
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showSaveDialog(parentWindow, {
    title: 'Export schema as PNG',
    defaultPath: `${filenameBase}.png`,
    filters: [{ name: 'PNG', extensions: ['png'] }]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }

  const html = buildSchemaCanvasHtml({
    exportTables,
    exportRelationships,
    svgWidth: exportWidth,
    svgHeight: exportHeight,
    title: safeTitle
  })

  let win
  try {
    win = await renderReportInHiddenWindow(html, {
      width: exportWidth,
      height: exportHeight
    })
    const image = await win.webContents.capturePage()
    await writeFile(result.filePath, image.toPNG())
    return { ok: true, filePath: result.filePath }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
})

ipcMain.handle('schema:send', async (event, { sessionId, scopeKey, message, model, currentPlan = null }) => {
  const store = await loadStore()
  const sessionForScope = (store.sessions || []).find(s => s.id === sessionId)
  if (!sessionBelongsToScope(sessionForScope, scopeKey)) {
    return { ok: false, error: 'Session not found for this schema planner' }
  }

  const apiKey = getApiKey(store)
  if (!apiKey) return { ok: false, error: 'No API key set' }

  const standalonePlanId = schemaPlanIdFromScope(scopeKey)
  const plans = standalonePlanId ? await loadSchemaPlans() : null
  if (standalonePlanId && !plans?.[standalonePlanId]?.id) {
    return { ok: false, error: 'Schema plan not found' }
  }

  const messages = await loadSessionMessages(sessionId)
  const userMessage = String(message || '').trim()
  if (!userMessage) return { ok: false, error: 'Message is required' }

  messages.push({ role: 'user', content: userMessage })

  const session = (store.sessions || []).find(s => s.id === sessionId)
  if (session && session.title === 'New session' && !session.titleManuallySet) {
    session.title = userMessage.length > 50 ? userMessage.slice(0, 47) + '...' : userMessage
    await saveStore(store)
    event.sender.send('schema:stream', { type: 'session_renamed', sessionId, title: session.title })
  }

  await saveSessionMessages(sessionId, messages)

  const assistantBlocks = []
  let assistantTurnSaved = false
  let errorStreamSent = false
  async function saveAssistantTurn(content) {
    messages.push({ role: 'assistant', content })
    await saveSessionMessages(sessionId, messages)
    assistantTurnSaved = true
  }
  async function savePartialErrorTurn(error) {
    const safeMessage = sanitizeChatErrorMessage(error)
    if (!assistantTurnSaved && assistantBlocks.length > 0) {
      await saveAssistantTurn([
        ...assistantBlocks,
        { type: 'text', content: `The schema planner stopped because of an error: ${safeMessage}` }
      ])
    }
    return safeMessage
  }

  const connectionScope = connectionScopeFromSchemaScope(scopeKey)
  const schemaForPrompt = connectionScope && connectionScope === activeConnKey ? activeSchema : ''
  const currentPlanForPrompt = currentPlan && typeof currentPlan === 'object'
    ? normalizeStoredSchemaPlan(currentPlan)
    : standalonePlanId && plans?.[standalonePlanId]?.plan
      ? normalizeStoredSchemaPlan(plans[standalonePlanId].plan)
      : null
  const controller = new AbortController()
  activeSchemaAbortController = controller

  try {
    await runSchemaAgent({
      userMessage: buildTimestampedMessage(userMessage),
      schema: schemaForPrompt,
      currentPlan: currentPlanForPrompt,
      model: normalizeModel(model),
      messageHistory: messages.slice(0, -1),
      apiKey,
      signal: controller.signal,
      onEvent: async (evt) => {
        if (evt.type === 'text_delta') {
          const last = assistantBlocks[assistantBlocks.length - 1]
          if (last?.type === 'text') {
            last.content += evt.text
          } else {
            assistantBlocks.push({ type: 'text', content: evt.text })
          }
        } else if (evt.type === 'schema_plan') {
          assistantBlocks.push({
            type: 'schema_plan',
            tables: evt.tables || [],
            relationships: evt.relationships || []
          })
        } else if (evt.type === 'done') {
          await saveAssistantTurn(assistantBlocks)
        } else if (evt.type === 'stopped') {
          const content = assistantBlocks.length > 0
            ? assistantBlocks
            : [{ type: 'text', content: 'Stopped.' }]
          await saveAssistantTurn(content)
        } else if (evt.type === 'error') {
          const safeMessage = await savePartialErrorTurn(evt.error)
          evt = { ...evt, error: safeMessage }
        }

        event.sender.send('schema:stream', { ...evt, sessionId })
        if (evt.type === 'error') errorStreamSent = true
      }
    })

    return { ok: true }
  } catch (err) {
    const safeMessage = await savePartialErrorTurn(err)
    if (!errorStreamSent) {
      event.sender.send('schema:stream', { type: 'error', error: safeMessage, sessionId })
    }
    return { ok: false, error: safeMessage }
  } finally {
    if (activeSchemaAbortController === controller) {
      activeSchemaAbortController = null
    }
  }
})

ipcMain.handle('schema:stop', async () => {
  if (activeSchemaAbortController) activeSchemaAbortController.abort()
  activeSchemaAbortController = null
  return { ok: true }
})

// ── Chat ─────────────────────────────────────────────────────────────────────

ipcMain.handle('chat:send', async (event, { sessionId, scopeKey, message, contextText, contextMode = 'balanced', model, selectedReportId = null, sqlCheck = null }) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }

  const store = await loadStore()
  const sessionForScope = (store.sessions || []).find(s => s.id === sessionId)
  if (!sessionBelongsToScope(sessionForScope, scopeKey)) {
    return { ok: false, error: 'Session not found for this connection' }
  }
  if (activeConnKey !== scopeKey) {
    return { ok: false, error: 'Active database does not match this chat session' }
  }
  const apiKey = getApiKey(store)
  if (!apiKey) return { ok: false, error: 'No API key set' }
  if (duplicatingChatSessionIds.has(sessionId)) {
    return { ok: false, error: 'Wait for this chat to finish duplicating before sending a message.' }
  }

  if (isChatSessionActive(sessionId)) return { ok: false, error: 'This chat is already processing a message.' }
  beginActiveChatSession(sessionId)
  try {
  const messages = ensureSessionResultIds(sessionId, await loadSessionMessages(sessionId)).messages
  let resolvedSqlCheck = null
  try {
    if (sqlCheck) resolvedSqlCheck = resolveSqlDraftCheck(messages, sqlCheck, activeIsGroup ? activeGroupMembers : null)
  } catch (error) {
    return { ok: false, error: error.message }
  }
  if (resolvedSqlCheck) message = buildSqlDraftCheckMessage(resolvedSqlCheck)
  messages.push({ id: `msg_${randomUUID()}`, role: 'user', content: message })

  const session = (store.sessions || []).find(s => s.id === sessionId)
  if (session && session.title === 'New session' && !session.titleManuallySet) {
    session.title = message.length > 50 ? message.slice(0, 47) + '…' : message
    await saveStore(store)
    event.sender.send('session:renamed', { sessionId, title: session.title })
  }

  await saveSessionMessages(sessionId, messages)

  const assistantBlocks = []
  const assistantMessageId = `msg_${randomUUID()}`
  let assistantTurnSaved = false
  let errorStreamSent = false
  async function saveAssistantTurn(content) {
    messages.push({ id: assistantMessageId, role: 'assistant', content })
    await saveSessionMessages(sessionId, messages)
    assistantTurnSaved = true
  }
  async function savePartialErrorTurn(error) {
    const safeMessage = sanitizeChatErrorMessage(error)
    if (!assistantTurnSaved && assistantBlocks.length > 0) {
      await saveAssistantTurn([
        ...assistantBlocks,
        { id: `block_${randomUUID()}`, type: 'text', content: `The agent stopped because of an error: ${safeMessage}` }
      ])
    }
    return safeMessage
  }
  const agentMessage = buildTimestampedMessage(buildTaggedTableContext(resolvedSqlCheck ? buildSqlDraftCheckPrompt(resolvedSqlCheck) : message, activeSchemaTree))
  const groupDatabases = activeIsGroup
    ? activeGroupMembers.map(member => ({ id: member.id, name: member.name, dbType: member.dbType || 'postgres' }))
    : []
  const sessionReports = await loadSessionReports(sessionId)
  let currentReports = sessionReports.map(reportMetadata)
  const selectedReport = selectedReportId
    ? sessionReports.find(report => report.id === selectedReportId && report.scopeKey === scopeKey)
    : null
  const controller = new AbortController()
  activeAbortController = controller

  function resolveReportCharts(specs) {
    return normalizeChartSpecs(Array.isArray(specs) ? specs.map(spec => {
      if (!spec?.chartId) return spec
      if (Object.keys(spec).some(key => key !== 'chartId')) throw new Error('Chart references accept only chartId.')
      return structuredClone(findChart(messages, assistantBlocks, spec.chartId).config)
    }) : specs)
  }

  async function createReport(input = {}) {
    const validation = validateReportHtml(input.html)
    if (!validation.ok) throw new Error(validation.error)
    const now = new Date().toISOString()
    const report = {
      id: `rpt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId,
      scopeKey,
      title: String(input.title || 'Untitled report').trim().slice(0, 120) || 'Untitled report',
      summary: String(input.summary || '').trim().slice(0, 280),
      html: validation.html,
      chartSpecs: resolveReportCharts(input.chartSpecs),
      version: 1,
      createdAt: now,
      updatedAt: now
    }
    await upsertSessionReport(sessionId, report)
    return report
  }

  async function updateExistingReport(reportId, input = {}) {
    const id = String(reportId || '').trim()
    if (!id) throw new Error('Report update skipped: reportId was empty.')
    const existing = await getSessionReport(sessionId, id)
    if (!existing || existing.scopeKey !== scopeKey) throw new Error('Report not found for this chat.')
    const validation = validateReportHtml(input.html)
    if (!validation.ok) throw new Error(validation.error)
    const now = new Date().toISOString()
    const report = {
      ...existing,
      title: String(input.title || existing.title || 'Untitled report').trim().slice(0, 120) || 'Untitled report',
      summary: String(input.summary || existing.summary || '').trim().slice(0, 280),
      html: validation.html,
      chartSpecs: resolveReportCharts(input.chartSpecs),
      version: (existing.version || 1) + 1,
      updatedAt: now
    }
    await upsertSessionReport(sessionId, report)
    return report
  }

  async function assertChartSession() {
    if (controller.signal.aborted || !await validateSessionScope(sessionId, scopeKey)) {
      throw new Error('Chart operation canceled or chat no longer exists.')
    }
  }
  async function renderAdvancedChart(input) {
    await assertChartSession()
    return { id: `block_${randomUUID()}`, type: 'advanced_chart', revision: 1,
      config: resolveChartInput(input, messages, assistantBlocks) }
  }
  async function getChart(id) {
    await assertChartSession()
    return structuredClone(findChart(messages, assistantBlocks, id))
  }
  async function updateChart(id, expectedRevision, patch) {
    await assertChartSession()
    const block = findChart(messages, assistantBlocks, id)
    const updated = reviseChart(block, expectedRevision, patch)
    const previous = { ...block }
    Object.assign(block, updated)
    try {
      // Mutate this turn's canonical transcript so its final save keeps the edit.
      await saveSessionMessages(sessionId, messages)
    } catch (error) {
      Object.assign(block, previous)
      throw error
    }
    return structuredClone(updated)
  }

  async function renderRichResponse(input = {}) {
    const validation = sanitizeRichResponse(input)
    if (!validation.ok) throw new Error(validation.error)
    return validation.value
  }

  try {
    await runAgent({
      userMessage: agentMessage,
      sqlCheck: resolvedSqlCheck,
      schema: activeSchema,
      contextText,
      contextMode,
      model: normalizeModel(model),
      dbType: activeDbType,
      messageHistory: messages.slice(0, -1),
      apiKey,
      groupDatabases,
      memberRules: activeIsGroup
        ? groupRulesView(store, await loadConnectionContexts(), scopeKey).members.filter(member => groupDatabases.some(db => db.id === member.id))
        : [],
      signal: controller.signal,
      runQuery: activeIsGroup
        ? async (databaseId, sql) => {
            const client = activeClients.get(databaseId)
            if (!client) throw new Error(`Unknown or disconnected database: ${databaseId}`)
            try {
              return await runQuery(client, sql)
            } catch (err) {
              await handleConnectionLostIfNeeded(err, client)
              throw err
            }
          }
        : async (sql) => {
            const client = activeClient
            try {
              return await runQuery(client, sql)
            } catch (err) {
              await handleConnectionLostIfNeeded(err, client)
              throw err
            }
          },
      scanRedisKeys: async (pattern, count) => {
        const client = activeClient
        try {
          return await scanRedisKeys(client, pattern, count)
        } catch (err) {
          await handleConnectionLostIfNeeded(err, client)
          throw err
        }
      },
      getRedisKey: async (key) => {
        const client = activeClient
        try {
          return await getRedisKeyValue(client, key)
        } catch (err) {
          await handleConnectionLostIfNeeded(err, client)
          throw err
        }
      },
      updateContext: async (text) => {
        const contexts = await loadConnectionContexts()
        contexts[scopeKey] = text
        await saveConnectionContexts(contexts)
      },
      readContext: async () => {
        const contexts = await loadConnectionContexts()
        return contexts[scopeKey] || ''
      },
      createReport,
      updateReport: updateExistingReport,
      renderRichResponse,
      renderAdvancedChart,
      getChart,
      updateChart,
      charts: chartCatalog(messages),
      reports: currentReports,
      selectedReportId,
      selectedReport,
      onEvent: async (evt) => {
        if (evt.type === 'text_delta') {
          const last = assistantBlocks[assistantBlocks.length - 1]
          if (last?.type === 'text') {
            last.content += evt.text
          } else {
            assistantBlocks.push({ id: `block_${randomUUID()}`, type: 'text', content: evt.text })
          }
        } else if (evt.type === 'rules_loaded') {
          assistantBlocks.push({ id: `block_${randomUUID()}`, type: 'data_rules_reference', databaseId: evt.databaseId, databaseName: evt.databaseName, characterCount: evt.characterCount })
        } else if (evt.type === 'tool_start') {
          assistantBlocks.push({
            id: `block_${randomUUID()}`,
            type: 'tool_call',
            sql: evt.sql,
            redisAction: evt.redisAction,
            redisKey: evt.redisKey,
            redisPattern: evt.redisPattern,
            databaseId: evt.databaseId,
            databaseName: evt.databaseName,
            status: 'running'
          })
        } else if (evt.type === 'sql_draft') {
          if (scopeKey.startsWith('connection:')) evt = { ...evt, databaseId: scopeKey.slice('connection:'.length) }
          assistantBlocks.push({ id: `block_${randomUUID()}`, type: 'tool_call', sql: evt.sql, summary: evt.summary, databaseId: evt.databaseId, databaseName: evt.databaseName, status: 'draft' })
        } else if (evt.type === 'tool_result') {
          const last = assistantBlocks[assistantBlocks.length - 1]
          if (last?.type === 'tool_call') {
            last.status = 'done'
            if (evt.resultId) last.resultId = evt.resultId
            if (evt.redisResult) {
              last.redisResult = evt.redisResult
            } else {
              last.result = { columns: evt.columns, rows: evt.rows, rowCount: evt.rowCount }
              if (evt.modelContextMode) last.modelContextMode = evt.modelContextMode
              if (Number.isFinite(evt.modelRowsIncluded)) last.modelRowsIncluded = evt.modelRowsIncluded
              if (Number.isFinite(evt.profileRowsScanned)) last.profileRowsScanned = evt.profileRowsScanned
            }
            last.databaseId = evt.databaseId
            last.databaseName = evt.databaseName
          }
        } else if (evt.type === 'tool_error') {
          const last = assistantBlocks[assistantBlocks.length - 1]
          const safeMessage = sanitizeErrorMessage(evt.error)
          if (last?.type === 'tool_call') {
            last.status = 'error'
            last.error = safeMessage
            last.databaseId = evt.databaseId
            last.databaseName = evt.databaseName
          }
          evt = { ...evt, error: safeMessage }
        } else if (evt.type === 'advanced_chart') {
          assistantBlocks.push({ id: evt.id, type: 'advanced_chart', revision: evt.revision, config: evt.config })
        } else if (evt.type === 'chart_updated') {
          // Keep one lightweight redisplay in this reply; exports still use the original chart.
          const reference = appendChartReference(assistantBlocks, evt.blockId, `block_${randomUUID()}`)
          evt = { ...evt, reference }
        } else if (evt.type === 'chart') {
          assistantBlocks.push({ id: `block_${randomUUID()}`, type: 'chart', config: evt.config })
        } else if (evt.type === 'rich_response') {
          const richBlock = {
            id: `block_${randomUUID()}`,
            type: 'rich_response',
            title: evt.title,
            html: evt.html,
            contextText: evt.contextText
          }
          assistantBlocks.push(richBlock)
          evt = { ...richBlock }
        } else if (evt.type === 'report_created' || evt.type === 'report_updated') {
          const meta = reportMetadata(evt.report)
          currentReports = evt.type === 'report_created'
            ? [meta, ...currentReports.filter(report => report.id !== meta.id)]
            : currentReports.map(report => report.id === meta.id ? meta : report)
          assistantBlocks.push({
            id: `block_${randomUUID()}`,
            type: 'report',
            reportId: meta.id,
            title: meta.title,
            summary: meta.summary,
            version: meta.version,
            status: evt.type === 'report_updated' ? 'updated' : 'created'
          })
          evt = { ...evt, report: meta }
        } else if (evt.type === 'done') {
          await saveAssistantTurn(assistantBlocks)
        } else if (evt.type === 'stopped') {
          const content = assistantBlocks.length > 0
            ? assistantBlocks.map(block => block?.type === 'tool_call' && block.status === 'running'
              ? { ...block, status: 'error', error: 'Stopped.' }
              : block)
            : [{ id: `block_${randomUUID()}`, type: 'text', content: 'Stopped.' }]
          await saveAssistantTurn(content)
        } else if (evt.type === 'error') {
          const safeMessage = await savePartialErrorTurn(evt.error)
          evt = { ...evt, error: safeMessage }
        }

        event.sender.send('chat:stream', { ...evt, sessionId })
        if (evt.type === 'error') errorStreamSent = true
      }
    })

    return { ok: true }
  } catch (err) {
    const safeMessage = await savePartialErrorTurn(err)
    if (!errorStreamSent) {
      event.sender.send('chat:stream', { type: 'error', error: safeMessage, sessionId })
    }
    return { ok: false, error: safeMessage }
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null
    }
  }
  } finally {
    endActiveChatSession(sessionId)
  }
})

ipcMain.handle('chat:stop', async () => {
  if (activeAbortController) activeAbortController.abort()
  const clients = new Set()
  if (activeClient) clients.add(activeClient)
  for (const client of activeClients.values()) {
    if (client) clients.add(client)
  }
  for (const client of clients) {
    cancelActiveQuery(client).catch(() => {})
  }
  return { ok: true }
})

// ── Saved connections ─────────────────────────────────────────────────────────

const CONNECTION_COLOR_VALUES = new Set([
  '#2563eb',
  '#0891b2',
  '#0d9488',
  '#059669',
  '#65a30d',
  '#ca8a04',
  '#ea580c',
  '#dc2626',
  '#e11d48',
  '#db2777',
  '#c026d3',
  '#9333ea',
  '#7c3aed',
  '#4f46e5',
  '#0284c7',
  '#475569',
  '#64748b',
  '#78716c',
  '#a16207',
  '#be123c'
])

function normalizeConnectionColor(color) {
  if (!color) return undefined
  const value = String(color).trim().toLowerCase()
  return CONNECTION_COLOR_VALUES.has(value) ? value : undefined
}

function devConnectionProfile() {
  return getDevConnectionProfile({ isPackaged: app.isPackaged, nodeEnv: process.env.NODE_ENV })
}

function isDevProfileRequest(value) {
  const fixture = devConnectionProfile()?.connection
  return Boolean(fixture && (value?.id === fixture.id || value?.connectionId === fixture.id || value?.host === fixture.host))
}

ipcMain.handle('connections:list', async () => {
  const store = await loadStore()
  const fixture = devConnectionProfile()
  return [...(fixture ? [fixture.connection] : []), ...(store.savedConnections || [])].map(conn => {
    if (conn.type === 'group') return conn
    const { passwordEncrypted, ...rest } = conn
    return { ...rest, password: decryptPassword(conn) }
  })
})

ipcMain.handle('connections:exportProfile', async (event, id, options = {}) => {
  try {
    const store = await loadStore()
    const fixture = devConnectionProfile()
    const demo = fixture?.connection.id === id ? fixture : null
    const connection = demo?.connection || (store.savedConnections || []).find(item => item.id === id)
    if (!connection) return { ok: false, error: 'Connection not found.' }
    let password = connection.password || ''
    if (connection.passwordEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Saved password is unavailable on this computer. Re-enter and save it before exporting.' }
      try {
        password = safeStorage.decryptString(Buffer.from(connection.passwordEncrypted, 'base64'))
      } catch {
        return { ok: false, error: 'Could not unlock the saved password. Re-enter and save it before exporting.' }
      }
    }
    const scopeKey = `connection:${id}`
    const extras = {}
    if (options.includeRules === true) extras.rules = demo ? demo.rules : (await loadConnectionContexts())[scopeKey] || ''
    if (options.includeCommands === true && connection.type !== 'redis') extras.commands = createCommandExportDocument(demo ? demo.commands : store.commands?.[scopeKey] || []).commands
    const document = createConnectionProfile({ ...connection, password }, extras)
    const contents = `${JSON.stringify(document, null, 2)}\n`
    if (Buffer.byteLength(contents, 'utf8') > PROFILE_MAX_BYTES) return { ok: false, error: 'Connection profile is too large (maximum 8 MB).' }
    const safeName = String(connection.name || 'connection').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 100)
    const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Download connection profile',
      defaultPath: `${safeName}.querylogik-connection.json`,
      filters: [{ name: 'QueryLogik connection profile', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    await writeFile(result.filePath, contents, { encoding: 'utf8', mode: 0o600 })
    return { ok: true }
  } catch {
    return { ok: false, error: 'Could not export this connection profile.' }
  }
})

ipcMain.handle('connections:importProfile', async (event) => {
  try {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Import connection profile',
      filters: [{ name: 'QueryLogik connection profile', extensions: ['json'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
    const info = await stat(result.filePaths[0])
    if (!info.isFile() || info.size > PROFILE_MAX_BYTES) return { ok: false, error: 'Choose a connection profile no larger than 8 MB.' }
    const contents = await readFile(result.filePaths[0], 'utf8')
    try {
      return { ok: true, connection: parseConnectionProfile(contents) }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  } catch {
    return { ok: false, error: 'Could not read the connection profile.' }
  }
})

ipcMain.handle('connections:save', async (_, connection) => {
  if (isDevProfileRequest(connection)) return { ok: false, error: 'The development demo is read-only. Download its profile to test export options.' }
  const store = await loadStore()
  const existing = store.savedConnections || []
  const id = connection.id || randomUUID()
  let profileExtras
  try {
    if (connection.profileExtras !== undefined) {
      if (connection.id || !['postgres', 'redshift', 'mysql', 'redis', 'd1'].includes(connection.type)) throw new Error('Profile extras require a new supported connection.')
      profileExtras = normalizeProfileExtras(connection.profileExtras, connection.type)
    }
  } catch (error) { return { ok: false, error: error.message } }
  const isGroup = connection.type === 'group'

  let entry
  const existingEntry = existing.find(c => c.id === id)
  const preservedPin = Number.isFinite(Number(existingEntry?.pinnedAt)) ? { pinnedAt: Number(existingEntry.pinnedAt) } : {}
  if (isGroup) {
    const members = Array.isArray(connection.connections) ? connection.connections : []
    const hasRedisMember = members.some(memberId => existing.find(conn => conn.id === memberId)?.type === 'redis')
    if (hasRedisMember) {
      return { ok: false, error: 'redis_group_not_supported', message: 'Redis connections cannot be added to connection groups.' }
    }
    const connectionColor = normalizeConnectionColor(connection.connectionColor)
    entry = {
      id,
      type: 'group',
      name: String(connection.name || '').trim(),
      ...preservedPin,
      ...(connectionColor ? { connectionColor } : {}),
      connections: members,
      memberRules: groupRuleSettings({ ...existingEntry, connections: members }, !existingEntry)
    }
  } else {
    const { profileExtras: _extras, password, passwordEncrypted: _drop, connectionString: rawConnectionString, dbType: _runtimeDbType, connectionColor: rawConnectionColor, ...rest } = connection
    if (connection.type === 'd1') {
      validateD1Credentials(connection)
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable. Cannot save the D1 API token.')
    }
    const urlFields = rawConnectionString && !['sqlite', 'd1'].includes(connection.type)
      ? connectionUrlFields(rawConnectionString) : null
    const sanitizedConnectionString = urlFields?.connectionString
    const connectionColor = normalizeConnectionColor(rawConnectionColor)
    const isSqlite = connection.type === 'sqlite'
    entry = {
      ...rest,
      id,
      type: connection.type || rest.type || 'postgres',
      ...preservedPin,
      ...(connectionColor ? { connectionColor } : {}),
      ...(!isSqlite && rawConnectionString && sanitizedConnectionString
        ? { connectionString: sanitizedConnectionString, connectionStringMode: true }
        : {}),
      ...(!isSqlite ? encryptPassword(password || urlFields?.password) : {})
    }
  }
  const scopeKey = `connection:${id}`
  const previousConnections = [...existing]
  const previousCommands = store.commands
  let importedContexts
  try {
    if (profileExtras?.rules !== undefined) {
      importedContexts = await loadConnectionContexts()
      importedContexts[scopeKey] = profileExtras.rules
      await saveConnectionContexts(importedContexts)
    }
    if (profileExtras?.commands) {
      const now = new Date().toISOString()
      store.commands = { ...store.commands, [scopeKey]: profileExtras.commands.map(command => ({ ...command, id: randomUUID(), createdAt: now, updatedAt: now })) }
    }
    const idx = existing.findIndex(c => c.id === id)
    if (idx >= 0) existing[idx] = entry
    else existing.unshift(entry)
    store.savedConnections = existing
    await saveStore(store)
  } catch (error) {
    if (profileExtras) {
      store.savedConnections = previousConnections
      store.commands = previousCommands
      if (importedContexts) {
        delete importedContexts[scopeKey]
        try { await saveConnectionContexts(importedContexts) } catch {}
      }
      try { await saveStore(store) } catch {}
    }
    throw error
  }
  if (entry.type === 'group') return entry
  const { passwordEncrypted, ...returnEntry } = entry
  return { ...returnEntry, password: decryptPassword(entry) }
})

ipcMain.handle('connections:updateMetadata', async (_, id, patch = {}) => {
  if (isDevProfileRequest({ id })) return { ok: false, error: 'The development demo is read-only.' }
  if (!id) return { ok: false, error: 'Connection ID is required' }

  const store = await loadStore()
  const existing = store.savedConnections || []
  const idx = existing.findIndex(c => c.id === id)
  if (idx < 0) return { ok: false, error: 'Saved connection not found' }

  const next = { ...existing[idx] }
  if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const trimmedName = String(patch.name || '').trim()
    if (!trimmedName) return { ok: false, error: 'Connection name is required' }
    next.name = trimmedName
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'connectionColor')) {
    const color = normalizeConnectionColor(patch.connectionColor)
    if (patch.connectionColor && !color) return { ok: false, error: 'Invalid connection color' }
    if (color) next.connectionColor = color
    else delete next.connectionColor
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'pinnedAt')) {
    if (patch.pinnedAt === null || patch.pinnedAt === undefined || patch.pinnedAt === false) {
      delete next.pinnedAt
    } else {
      const pinnedAt = Number(patch.pinnedAt)
      if (!Number.isFinite(pinnedAt)) return { ok: false, error: 'Invalid pin value' }
      next.pinnedAt = pinnedAt
    }
  }

  existing[idx] = next
  store.savedConnections = existing
  await saveStore(store)

  if (next.type === 'group') return { ok: true, connection: next }

  const { passwordEncrypted, ...returnEntry } = next
  return { ok: true, connection: { ...returnEntry, password: decryptPassword(next) } }
})

ipcMain.handle('connections:delete', async (_, id) => {
  const store = await loadStore()
  const existing = store.savedConnections || []
  const deleted = existing.find(c => c.id === id)
  if (!deleted) return { ok: true }

  if (deleted.type === 'group') {
    store.savedConnections = existing.filter(c => c.id !== id)
  } else {
    const nextConnections = existing
      .filter(c => c.id !== id)
      .map(c => {
        if (c.type !== 'group') return c
        return { ...c, connections: (c.connections || []).filter(memberId => memberId !== id) }
      })
      .filter(c => c.type !== 'group' || (c.connections || []).length >= 2)
    store.savedConnections = nextConnections
  }
  if (store.commands && typeof store.commands === 'object') {
    for (const scopeKey of removedCommandScopeKeys(existing, store.savedConnections)) delete store.commands[scopeKey]
  }
  await saveStore(store)
  return { ok: true }
})

// ── Raw SQL query ─────────────────────────────────────────────────────────────

function serializeDbError(err) {
  const position = Number(err?.position)
  return {
    message: err?.message || 'Query failed.',
    code: err?.code,
    severity: err?.severity,
    detail: err?.detail,
    hint: err?.hint,
    position: Number.isFinite(position) && position > 0 ? position : null,
    where: err?.where,
    schema: err?.schema,
    table: err?.table,
    column: err?.column,
    constraint: err?.constraint
  }
}

ipcMain.handle('db:query', async (_, request) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  let client = null
  try {
    const sql = typeof request === 'string' ? request : request?.sql
    const databaseId = typeof request === 'string' ? null : request?.databaseId
    client = activeIsGroup && databaseId ? activeClients.get(databaseId) : activeClient
    if (!sql || typeof sql !== 'string') return { ok: false, error: 'SQL is required.' }
    if (activeIsGroup && databaseId && !client) return { ok: false, error: `Unknown or disconnected database: ${databaseId}` }
    activeRawQueryClient = client
    const result = await runQueryUnrestricted(client, sql)
    return { ok: true, ...result }
  } catch (err) {
    await handleConnectionLostIfNeeded(err, client)
    const dbError = serializeDbError(err)
    return { ok: false, error: dbError.message, dbError }
  } finally {
    activeRawQueryClient = null
  }
})

ipcMain.handle('db:queryStop', async () => {
  const client = activeRawQueryClient || activeClient
  if (client) {
    cancelActiveQuery(client).catch(() => {})
  }
  return { ok: true }
})

ipcMain.handle('db:schema', async () => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  const client = activeClient
  try {
    if (activeIsGroup) {
      activeSchemaTree = activeGroupMembers.map(member => ({
        id: member.id,
        name: member.name,
        dbType: member.dbType || 'postgres',
        schemaTree: member.schemaTree || []
      }))
      return { ok: true, schemaTree: activeSchemaTree }
    }
    activeSchemaTree = await getSchemaTree(client, activeDbType)
    return { ok: true, schemaTree: activeSchemaTree }
  } catch (err) {
    await handleConnectionLostIfNeeded(err, client)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('db:tableSchema', async (_, tableRef) => {
  const unavailable = getDbUnavailableError()
  if (unavailable) return { ok: false, error: unavailable }
  let client = null
  try {
    client = activeIsGroup && tableRef?.databaseId ? activeClients.get(tableRef.databaseId) : activeClient
    if (activeIsGroup && tableRef?.databaseId && !client) return { ok: false, error: `Unknown or disconnected database: ${tableRef.databaseId}` }
    const dbType = activeIsGroup && tableRef?.databaseId
      ? activeClientDbTypes.get(tableRef.databaseId) || 'postgres'
      : activeDbType
    const schema = await getTableSchema(client, tableRef, dbType)
    return { ok: true, schema }
  } catch (err) {
    await handleConnectionLostIfNeeded(err, client)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('model:get', async (_, connKey) => {
  if (!connKey) return DEFAULT_MODEL_ID
  const store = await loadStore()
  return normalizeModel(store.modelChoices?.[connKey])
})

ipcMain.handle('model:set', async (_, connKey, model) => {
  if (!connKey) return { ok: false, error: 'Connection key is required' }
  const normalizedModel = normalizeModel(model)
  const store = await loadStore()
  store.modelChoices = { ...(store.modelChoices || {}), [connKey]: normalizedModel }
  await saveStore(store)
  return { ok: true, model: normalizedModel }
})

// ── Onboarding ────────────────────────────────────────────────────────────────

ipcMain.handle('onboarding:get', async () => {
  const store = await loadStore()
  return {
    guidedUserEducationTipsSeen: Boolean(store.onboarding?.guidedUserEducationTipsSeen)
  }
})

ipcMain.handle('onboarding:markGuidedUserEducationTipsSeen', async () => {
  const store = await loadStore()
  store.onboarding = {
    ...(store.onboarding || {}),
    guidedUserEducationTipsSeen: true
  }
  await saveStore(store)
  return { ok: true }
})

// ── Connection context ────────────────────────────────────────────────────────

ipcMain.handle('context:groupRules', async (_, scopeKey) => {
  try {
    return { ok: true, ...groupRulesView(await loadStore(), await loadConnectionContexts(), scopeKey) }
  } catch (error) { return { ok: false, error: error.message } }
})

ipcMain.handle('context:setGroupRules', async (_, scopeKey, patch) => {
  try {
    const store = await loadStore()
    updateGroupRuleSettings(store, scopeKey, patch)
    await saveStore(store)
    return { ok: true, ...groupRulesView(store, await loadConnectionContexts(), scopeKey) }
  } catch (error) { return { ok: false, error: error.message } }
})

ipcMain.handle('context:saveMemberRules', async (_, scopeKey, memberId, rules, expectedRules) => {
  try {
    const store = await loadStore()
    const contexts = await loadConnectionContexts()
    updateMemberRules(store, contexts, scopeKey, memberId, rules, expectedRules)
    await saveConnectionContexts(contexts)
    return { ok: true, ...groupRulesView(store, contexts, scopeKey) }
  } catch (error) { return { ok: false, error: error.message } }
})

ipcMain.handle('context:get', async (_, key) => {
  const contexts = await loadConnectionContexts()
  return contexts[key] || ''
})

ipcMain.handle('context:save', async (_, key, text) => {
  const contexts = await loadConnectionContexts()
  contexts[key] = text
  await saveConnectionContexts(contexts)
  return { ok: true }
})

ipcMain.handle('sqlDraft:get', async (_, connKey, sessionId) => {
  if (!connKey || !sessionId) return ''
  const store = await loadStore()
  return store.sqlDrafts?.[connKey]?.[sessionId] || ''
})

ipcMain.handle('sqlDraft:save', async (_, connKey, sessionId, text) => {
  if (!connKey || !sessionId) return { ok: false, error: 'Connection key and session ID are required' }
  const store = await loadStore()
  store.sqlDrafts = {
    ...(store.sqlDrafts || {}),
    [connKey]: {
      ...(store.sqlDrafts?.[connKey] || {}),
      [sessionId]: text || ''
    }
  }
  await saveStore(store)
  return { ok: true }
})

ipcMain.handle('savedSqls:list', async (_, connKey) => {
  if (!connKey) return []
  const store = await loadStore()
  return store.savedSqls?.[connKey] || []
})

ipcMain.handle('savedSqls:save', async (_, connKey, entry) => {
  const name = String(entry?.name || '').trim()
  const sql = String(entry?.sql || '').trim()
  if (!connKey || !name || !sql) return { ok: false, error: 'Connection key, name, and SQL are required' }
  const store = await loadStore()
  const savedEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    sql,
    createdAt: new Date().toISOString()
  }
  store.savedSqls = {
    ...(store.savedSqls || {}),
    [connKey]: [savedEntry, ...(store.savedSqls?.[connKey] || [])]
  }
  await saveStore(store)
  return { ok: true, entry: savedEntry }
})

ipcMain.handle('savedSqls:update', async (_, connKey, id, patch = {}) => {
  if (!connKey || !id) return { ok: false, error: 'Connection key and saved SQL ID are required' }
  const store = await loadStore()
  const list = store.savedSqls?.[connKey] || []
  const idx = list.findIndex(entry => entry.id === id)
  if (idx < 0) return { ok: false, error: 'Saved SQL not found' }

  const nextPatch = {}
  if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const name = String(patch.name || '').trim()
    if (!name) return { ok: false, error: 'Name is required' }
    nextPatch.name = name
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'sql')) {
    const sql = String(patch.sql || '').trim()
    if (!sql) return { ok: false, error: 'SQL is required' }
    nextPatch.sql = sql
  }

  const updatedEntry = { ...list[idx], ...nextPatch, updatedAt: new Date().toISOString() }
  const nextList = [...list]
  nextList[idx] = updatedEntry
  store.savedSqls = { ...(store.savedSqls || {}), [connKey]: nextList }
  await saveStore(store)
  return { ok: true, entry: updatedEntry }
})

ipcMain.handle('savedSqls:delete', async (_, connKey, id) => {
  if (!connKey || !id) return { ok: false, error: 'Connection key and saved SQL ID are required' }
  const store = await loadStore()
  const list = (store.savedSqls?.[connKey] || []).filter(entry => entry.id !== id)
  store.savedSqls = { ...(store.savedSqls || {}), [connKey]: list }
  await saveStore(store)
  return { ok: true }
})

function commandNameExists(commands, name, ignoredId = null) {
  const normalizedName = normalizeCommandName(name)
  return commands.some(command => command.id !== ignoredId && normalizeCommandName(command.name) === normalizedName)
}

ipcMain.handle('commands:list', async (_, scopeKey) => {
  const store = await loadStore()
  if (!commandScopeRecord(store, scopeKey)) return []
  return sortCommands(store.commands?.[scopeKey] || [])
})

ipcMain.handle('commands:create', async (_, scopeKey, input) => {
  const store = await loadStore()
  if (!commandScopeRecord(store, scopeKey)) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  const validation = validateCommandFields(input)
  if (!validation.ok) return validation
  const list = store.commands?.[scopeKey] || []
  if (commandNameExists(list, validation.value.name)) return { ok: false, error: `/${validation.value.name} already exists in this scope.` }
  const timestamp = new Date().toISOString()
  const entry = { id: randomUUID(), ...validation.value, createdAt: timestamp, updatedAt: timestamp }
  store.commands = { ...(store.commands || {}), [scopeKey]: [entry, ...list] }
  await saveStore(store)
  return { ok: true, entry }
})

ipcMain.handle('commands:update', async (_, scopeKey, id, patch = {}) => {
  const store = await loadStore()
  if (!commandScopeRecord(store, scopeKey)) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  if (!id) return { ok: false, error: 'Command ID is required.' }
  const validation = validateCommandFields(patch, { partial: true })
  if (!validation.ok) return validation
  const list = store.commands?.[scopeKey] || []
  const existing = list.find(command => command.id === id)
  if (!existing) return { ok: false, error: 'Command not found.' }
  if (validation.value.name && commandNameExists(list, validation.value.name, id)) {
    return { ok: false, error: `/${validation.value.name} already exists in this scope.` }
  }
  const entry = { ...existing, ...validation.value, updatedAt: new Date().toISOString() }
  const nextList = sortCommands([entry, ...list.filter(command => command.id !== id)])
  store.commands = { ...(store.commands || {}), [scopeKey]: nextList }
  await saveStore(store)
  return { ok: true, entry }
})

ipcMain.handle('commands:delete', async (_, scopeKey, id) => {
  const store = await loadStore()
  if (!commandScopeRecord(store, scopeKey)) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  if (!id) return { ok: false, error: 'Command ID is required.' }
  const list = store.commands?.[scopeKey] || []
  if (!list.some(command => command.id === id)) return { ok: false, error: 'Command not found.' }
  const nextList = list.filter(command => command.id !== id)
  store.commands = { ...(store.commands || {}) }
  if (nextList.length > 0) store.commands[scopeKey] = nextList
  else delete store.commands[scopeKey]
  await saveStore(store)
  return { ok: true }
})

ipcMain.handle('commands:export', async (event, scopeKey, commandId = null) => {
  const store = await loadStore()
  const scope = commandScopeRecord(store, scopeKey)
  if (!scope) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  const list = sortCommands(store.commands?.[scopeKey] || [])
  const commands = commandId ? list.filter(command => command.id === commandId) : list
  if (commandId && commands.length === 0) return { ok: false, error: 'Command not found.' }
  if (commands.length === 0) return { ok: false, error: 'There are no commands to download.' }

  const safeName = String(commandId ? commands[0].name : `${scope.name || 'querylogik'}-commands`)
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '') || 'querylogik-commands'
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showSaveDialog(parentWindow, {
    title: commandId ? `Download /${commands[0].name}` : 'Download Commands',
    defaultPath: `${safeName}.querylogik-commands.json`,
    filters: [{ name: 'QueryLogik Commands', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }

  try {
    await writeFile(result.filePath, `${JSON.stringify(createCommandExportDocument(commands), null, 2)}\n`, 'utf8')
    return { ok: true, filePath: result.filePath, count: commands.length }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not download Commands.' }
  }
})

ipcMain.handle('commands:importPreview', async (event, scopeKey) => {
  const store = await loadStore()
  const scope = commandScopeRecord(store, scopeKey)
  if (!scope) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  const parentWindow = BrowserWindow.fromWebContents(event.sender)
  const result = await dialog.showOpenDialog(parentWindow, {
    title: 'Upload Commands',
    filters: [{ name: 'QueryLogik Commands', extensions: ['json'] }],
    properties: ['openFile']
  })
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }

  const filePath = result.filePaths[0]
  try {
    const fileStats = await stat(filePath)
    if (!fileStats.isFile() || fileStats.size > COMMAND_IMPORT_MAX_FILE_BYTES) {
      return { ok: false, error: 'The Commands file must be a JSON file no larger than 5 MB.' }
    }
    const text = await readFile(filePath, 'utf8')
    const preview = previewCommandImport(JSON.parse(text), store.commands?.[scopeKey] || [])
    if (!preview.ok) return preview
    return {
      ...preview,
      fileName: basename(filePath),
      destination: {
        kind: scope.type === 'group' ? 'group' : 'connection',
        label: String(scope.name || '').trim() || (scope.type === 'group' ? 'Unnamed group' : 'Unnamed connection')
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, error: 'The selected Commands file is not valid JSON.' }
    return { ok: false, error: error.message || 'Could not read the Commands file.' }
  }
})

ipcMain.handle('commands:import', async (_, scopeKey, commands) => {
  const store = await loadStore()
  if (!commandScopeRecord(store, scopeKey)) return { ok: false, error: 'Command scope is not a saved relational connection or group.' }
  if (!Array.isArray(commands) || commands.length === 0) return { ok: false, error: 'No valid commands were selected for upload.' }

  const existing = store.commands?.[scopeKey] || []
  const preview = previewCommandImport({
    format: COMMAND_EXPORT_FORMAT,
    version: COMMAND_EXPORT_VERSION,
    commands
  }, existing)
  if (!preview.ok) return preview

  const timestamp = new Date().toISOString()
  const imported = preview.items
    .filter(item => item.status === 'ready')
    .map(item => ({ id: randomUUID(), ...item.command, createdAt: timestamp, updatedAt: timestamp }))
  const nextList = sortCommands([...imported, ...existing])
  if (imported.length > 0) {
    store.commands = { ...(store.commands || {}), [scopeKey]: nextList }
    await saveStore(store)
  }
  const skipped = preview.items.filter(item => item.status === 'skipped')
  return {
    ok: true,
    importedCount: imported.length,
    skippedCount: skipped.length,
    skipped,
    commands: nextList
  }
})

// ── App ──────────────────────────────────────────────────────────────────────

ipcMain.handle('app:getUpdateStatus', async () => getPublicUpdateState())

ipcMain.handle('app:openChangelog', () => shell.openExternal('https://querylogik.com/changelog'))
ipcMain.handle('app:checkForUpdates', async () => checkForAvailableUpdate())

ipcMain.handle('app:installUpdate', async () => downloadAndInstallUpdate())

ipcMain.handle('app:previewUpdateBanner', async () => previewUpdateBanner())

ipcMain.handle('app:sendErrorReport', async (_, payload) => {
  if (!distribution.managedServices) return { ok: false, error: 'Error reporting is disabled in community builds. Copy the details instead.' }
  const normalized = normalizeErrorReportPayload(payload)
  if (!normalized.ok) return normalized

  try {
    const response = await fetch(ERROR_REPORT_URL, {
      redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(normalized.report),
      signal: AbortSignal.timeout(ERROR_REPORT_TIMEOUT_MS)
    })
    const result = await response.json().catch(() => ({}))

    if (response.status === 429) {
      return { ok: false, error: 'Too many error reports. Please wait a bit and try again.' }
    }

    if (!response.ok || result?.ok === false) {
      return { ok: false, error: 'Could not send error report. Please try again later.' }
    }

    return { ok: true }
  } catch {
    return { ok: false, error: 'Could not reach error reporting service. Check your connection.' }
  }
})

ipcMain.handle('app:resizeForRecording', async (event) => {
  if (app.isPackaged) return { ok: false, error: 'Recording resize is only available in development.' }
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return { ok: false, error: 'No active window found.' }
  win.setSize(1920, 1080)
  win.center()
  return { ok: true }
})

// ── Config ───────────────────────────────────────────────────────────────────

ipcMain.handle('config:hasApiKey', async () => Boolean(getApiKey(await loadStore())))

ipcMain.handle('config:saveValidatedApiKey', async (_, rawApiKey) => {
  if (!rawApiKey || typeof rawApiKey !== 'string' || !rawApiKey.trim()) {
    return { ok: false, error: 'Anthropic API key is required.' }
  }

  const apiKey = rawApiKey.trim()
  try {
    await validateAnthropicApiKey(apiKey)
  } catch (err) {
    return { ok: false, error: anthropicKeyErrorMessage(err) }
  }

  const store = await loadStore()
  setApiKeyInStore(store, apiKey)
  await saveStore(store)
  return { ok: true }
})

ipcMain.handle('config:clearApiKey', async () => {
  const store = await loadStore()
  clearApiKeyFromStore(store)
  await saveStore(store)
  return { ok: true }
})

ipcMain.handle('config:getApiKey', async () => {
  const store = await loadStore()
  return getApiKey(store)
})


// CSV writes use an independent connection and never share an agent transaction.
registerCsvImport({
  ipcMain, dialog, BrowserWindow,
  getContext: () => ({
    scopeKey: activeClient ? activeConnKey : null,
    intent: activeConnectionIntent,
    tables: (activeIsGroup
      ? activeGroupMembers.filter(member => member.dbType !== 'd1').flatMap(member => (member.schemaTree || []).filter(table => table.type === 'table').map(table => ({ schema: table.schema, name: table.name, databaseId: member.id, databaseName: member.name, dbType: member.dbType })))
      : (activeDbType === 'd1' ? [] : activeSchemaTree || []).filter(table => table.type === 'table').map(table => ({ schema: table.schema, name: table.name, dbType: activeDbType })))
  }),
  openClient: async (context, table) => {
    const store = await loadStore()
    if (context.scopeKey !== activeConnKey || context.intent !== activeConnectionIntent || !activeClient) throw new Error('The active connection changed.')
    const id = table.databaseId || context.scopeKey.replace(/^connection:/, '')
    if (activeIsGroup && !activeGroupMembers.some(member => member.id === id)) throw new Error('Database is not in the active group.')
    const connection = (store.savedConnections || []).find(item => item.id === id && item.type !== 'group')
    if (!connection || ['redis', 'd1'].includes(connection.type)) throw new Error('CSV import is not supported for this connection.')
    const client = await connectToDb(buildCredentialsForSavedConnection(connection))
    // Import connections do not broadcast losses for the workspace connection.
    // Consume idle driver errors; individual queries still reject normally.
    client.on?.('error', () => {})
    return client
  },
  closeClient: disconnectFromDb,
  cancelQuery: cancelActiveQuery
})
