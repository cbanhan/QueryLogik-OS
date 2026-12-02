import { sqlDraftCheckMode } from '../shared/sqlDraftChecks.mjs'
import { advancedChartToolSchema } from '../shared/advancedCharts.mjs'
import { createToolContinuation } from './toolContinuation.mjs'
import { createGroupRuleSession } from './groupRules.mjs'
import Anthropic from '@anthropic-ai/sdk'
import { richResponseModelContext } from './richResponses/index.mjs'
import { parseDataMd, serializeDataMd } from '../shared/dataMd.js'
import { DEFAULT_MODEL_ID } from '../shared/modelCatalog.mjs'
import {
  LARGE_RESULT_MODEL_ROW_CAP,
  LARGE_RESULT_THRESHOLD_ROWS,
  buildQueryResultModelContext
} from './largeResult.mjs'

function sqlModeGuideline() {
  return 'Only run SELECT queries. Never run INSERT, UPDATE, DELETE, DROP, or DDL through run_sql_query. If the user wants to change data or schema, call draft_sql_query so the app creates a Suggested SQL card; never put mutation or DDL SQL only in assistant text.'
}

function dbTypeLabel(dbType) {
  if (dbType === 'redis') return 'Redis'
  if (dbType === 'mysql') return 'MySQL'
  if (dbType === 'd1') return 'Cloudflare D1 (SQLite dialect; query existing tables with SQLite SQL)'
  if (dbType === 'sqlite') return 'SQLite'
  if (dbType === 'redshift') return 'Amazon Redshift'
  return 'PostgreSQL'
}

function isRedisDb(dbType) {
  return String(dbType || '').toLowerCase() === 'redis'
}

function shouldForceDraftSqlTool(userMessage) {
  const text = String(userMessage || '').toLowerCase()
  if (!text.trim()) return false

  const sqlObjectWords = /\b(sql|query|statement|ddl|migration|schema|table|column|constraint|foreign\s+key|primary\s+key|index|view|trigger|function|policy|database|db|cascade)\b/
  const manualSqlRequest = /\b(give|write|draft|generate|create|make|provide|show)\b[\s\S]{0,80}\b(sql|query|statement|ddl|migration)\b/.test(text)
    || /\b(sql|query|statement|ddl|migration)\b[\s\S]{0,80}\b(for me|to copy|to review|manually|manual|sql pane)\b/.test(text)
  const schemaMutationRequest = /\b(create|alter|drop|truncate|insert|update|delete|merge|grant|revoke|rename)\b[\s\S]{0,80}\b(schema|table|column|constraint|foreign\s+key|primary\s+key|index|view|trigger|function|policy|database|db|cascade)\b/.test(text)
    || /\b(add|remove|change|modify)\b[\s\S]{0,80}\b(schema|table|column|constraint|foreign\s+key|primary\s+key|index|view|cascade)\b/.test(text)
    || /\bon\s+delete\s+cascade\b/.test(text)
  const explicitNonReadOnlySql = /\b(insert\s+into|update\s+\S+\s+set|delete\s+from|create\s+(table|view|index|schema|function|trigger|policy)|alter\s+(table|view|schema)|drop\s+(table|view|index|schema|function|trigger|policy)|truncate\s+table)\b/.test(text)

  return explicitNonReadOnlySql || manualSqlRequest || (schemaMutationRequest && sqlObjectWords.test(text))
}

// Use saved SQL artifacts as context, including drafts and intervening explanations.
function hasSqlHistory(messageHistory, requireResult = false) {
  return (messageHistory || []).some(message => message.role === 'assistant'
    && Array.isArray(message.content)
    && message.content.some(block => block?.type === 'tool_call'
      && (requireResult ? Boolean(block.result) && !block.error : Boolean(block.sql))))
}

function requestsFreshDatabaseEvidence(userMessage) {
  const text = String(userMessage || '').toLowerCase()
  return /\b(run|execute|test|rerun|re-run|refresh|fetch|retrieve)\b/.test(text)
    || /\bhow many\b/.test(text)
    || /\b(how many|count|total|show|list|find|check|what|which|who)\b[^.!?]{0,100}\b(right now|currently|today|latest|current|actually|in the database)\b/.test(text)
    || /\b(right now|currently|today|latest|current|actually)\b[^.!?]{0,100}\b(how many|count|total|show|list|find|check|records|rows)\b/.test(text)
}

function isExistingResultFollowUp(userMessage, messageHistory) {
  if (!hasSqlHistory(messageHistory, true) || requestsFreshDatabaseEvidence(userMessage)) return false
  const text = String(userMessage || '').toLowerCase().trim()
  const refersToExistingResult = /\b(this|that|these|those|it|result|results|output|above|previous|last|query|table|data)\b/.test(text)
  const transformsExistingResult = /\b(explain|interpret|summari[sz]e|rephrase|rewrite|format|convert|export|copy|clarify|mean|means|why|compare|sort|group|highlight|describe|chart|graph|plot|visuali[sz]e)\b/.test(text)
  return refersToExistingResult && transformsExistingResult
}

function isSqlExplanationFollowUp(userMessage, messageHistory) {
  if (!hasSqlHistory(messageHistory) || requestsFreshDatabaseEvidence(userMessage)) return false
  const text = String(userMessage || '').toLowerCase()
  const refersToSql = /\b(query|sql|statement|it|this|that|you)\b/.test(text)
  const explainsOrConfirms = /\b(explain|interpret|describe|clarify|why|walk me through|what does|how does|will this|would this|does this|will it|would it|does it|correct|right|in short|duplicates)\b/.test(text)
  return refersToSql && explainsOrConfirms
}

function chartModelMetadata(chart, includePreview = false) {
  const config = chart?.config || chart || {}
  return {
    id: chart.id,
    revision: chart.revision,
    config: {
      ...config,
      labels: includePreview ? config.labels?.slice(0, 12) : undefined,
      series: (config.series || []).map(series => ({
        ...series,
        data: includePreview ? series.data?.slice(0, 12) : undefined,
        pointCount: series.data?.length ?? series.pointCount
      }))
    },
    ...(includePreview ? { dataPreviewOnly: true, instruction: 'Data previews may be incomplete. Omit data in styling patches to preserve every stored point.' } : {})
  }
}

function isChartPresentationRequest(userMessage, charts) {
  if (!charts.length) return false
  const text = String(userMessage || '').toLowerCase()
  return /\b(chart|graph|plot|bars?|line|series|markers?|colors?|colours?|green|blue|red|purple|orange|dashed|dotted|opacity|palette)\b/.test(text)
    && /\b(make|change|style|recolor|recolour|color|colour|highlight|add|remove|thicker|thinner|dashed|dotted)\b/.test(text)
    && !/\b(refresh|rerun|re-run|latest|today|fetch|query)\b/.test(text)
}

function isExplicitReportRequest(userMessage) {
  const text = String(userMessage || '').toLowerCase()
  return /\b(report|brief|executive summary|write[- ]?up)\b/.test(text)
    && /\b(build|create|generate|produce|write|update|revise|edit|adjust|make)\b/.test(text)
}

function isNonDataSqlRequest(userMessage) {
  const text = String(userMessage || '').toLowerCase()
  const explainsSql = /\b(explain|interpret|describe|clarify|what does|how does|why does)\b/.test(text)
    && /\b(sql|query|select|with)\b/.test(text)
  const editsDataRules = /\b(update|edit|rewrite|append|save|change)\b[\s\S]{0,60}\b(data rules?|changelog|context)\b/.test(text)
  return explainsSql || editsDataRules
}

function shouldForceRunSqlTool(userMessage, messageHistory) {
  const text = String(userMessage || '').toLowerCase().trim()
  if (!text || shouldForceDraftSqlTool(text) || isExplicitReportRequest(text) || (isNonDataSqlRequest(text) && !requestsFreshDatabaseEvidence(text))) return false
  if (isSqlExplanationFollowUp(text, messageHistory) || isExistingResultFollowUp(text, messageHistory)) return false
  if (requestsFreshDatabaseEvidence(text)) return true

  const quantitativeRequest = /\b(how many|count|total|sum|average|avg|mean|median|minimum|maximum|min|max|percent(?:age)?|ratio|rate|revenue|sales|volume|balance|amount|number of)\b/.test(text)
  const currentDataRequest = /\b(current|currently|today|now|latest|most recent|recent|as of|up[- ]?to[- ]?date|live)\b/.test(text)
  const rowRetrievalRequest = /\b(show|list|find|fetch|pull|get|retrieve|look up|which|who)\b[\s\S]{0,100}\b(rows?|records?|entries|orders?|customers?|users?|accounts?|trades?|transactions?|products?|items?|events?|invoices?|payments?)\b/.test(text)
  const databaseFactQuestion = /\b(what|which|who|when|where)\b[\s\S]{0,80}\b(in|from|among|across|for)\b[\s\S]{0,80}\b(data|database|table|records?|rows?)\b/.test(text)

  return quantitativeRequest || (currentDataRequest && /\b(show|list|find|fetch|pull|get|retrieve|check|refresh|rerun|re-run|what|which|who|when|where|how)\b/.test(text)) || rowRetrievalRequest || databaseFactQuestion
}

function finalMessageText(finalMessage) {
  return (finalMessage?.content || [])
    .filter(block => block?.type === 'text')
    .map(block => block.text || '')
    .join('\n')
}

function containsUnverifiedDatabaseClaim(text) {
  const value = String(text || '')
  if (!value.trim()) return false

  const imitatesToolResult = /\bSQL:\s*(?:SELECT|WITH)\b[\s\S]*?\bResult:\s*\d+\s+rows?\b[\s\S]*?\bColumns:\s*[\s\S]*?\bSample rows?\s*\(/i.test(value)
  const includesReadQuery = /(?:^|```sql\s*|\bSQL:\s*)\s*(?:SELECT|WITH)\b[\s\S]{0,2000}?\bFROM\b/i.test(value)
  const explicitNumericFact = /\b(?:there (?:is|are|were)|found|returned|contains?|has|have|total(?:\s+\w+){0,4}(?:\s+is|\s*:)?|count(?:\s+\w+){0,4}(?:\s+is|\s*:)?|number of(?:\s+\w+){0,6}(?:\s+is|\s*:)?)[^\n.!?]{0,100}(?:\$?\d[\d,.]*%?)/i.test(value)
  const metricStatement = /(?:\$?\d[\d,.]*%?)\s+(?:rows?|records?|entries|orders?|customers?|users?|accounts?|trades?|transactions?|products?|items?|events?|invoices?|payments?)\b/i.test(value)

  return imitatesToolResult || includesReadQuery || explicitNumericFact || metricStatement
}

function runSqlToolDescription(isGroup = false, dbType = 'postgres') {
  if (isGroup) {
    return 'Execute a read-only SELECT/WITH query against one database in the active connection group. Use this when the user asks a data question or asks you to write, revise, or run SQL that should be answered from current database results. You must provide the target databaseId and use that database\'s SQL dialect.'
  }
  return `Execute a read-only SELECT/WITH query against the connected ${dbTypeLabel(dbType)} database. Use this when the user asks a data question or asks you to write, revise, or run SQL that should be answered from current database results.`
}

const CONTEXT_MODE_CONFIG = {
  balanced: {
    historyMessages: 16,
    assistantTextChars: 2000,
    historyToolSampleRows: 5,
    currentToolSampleRows: 5
  },
  detailed: {
    historyMessages: 32,
    assistantTextChars: 6000,
    historyToolSampleRows: 25,
    currentToolSampleRows: 25
  },
  full: {
    historyMessages: 60,
    assistantTextChars: 12000,
    historyToolSampleRows: 25,
    currentToolSampleRows: null
  }
}

const ANTHROPIC_STREAM_RETRY_DELAY_MS = 750

function normalizeContextMode(contextMode) {
  return Object.hasOwn(CONTEXT_MODE_CONFIG, contextMode) ? contextMode : 'balanced'
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function isRetriableAnthropicStreamError(err) {
  if (!err) return false
  if (typeof err.status === 'number') return err.status === 429 || err.status >= 500

  const name = String(err.name || '')
  const message = String(err.message || '')
  if (name === 'APIConnectionTimeoutError') return true
  if (name !== 'APIConnectionError') return false

  return /SSE Error|api_error|overloaded_error|Internal server error|Connection error/i.test(message)
}

function isDatedChangelogEntry(entry) {
  return /^\[\d{4}-\d{2}-\d{2}\]\s+/.test(entry)
}

function getChangelogTopic(entry) {
  const match = /^\[\d{4}-\d{2}-\d{2}\]\s+([^:]+):/.exec(entry)
  return match ? match[1].trim().toLowerCase() : ''
}

function trimChangelog(entries, limit = 15) {
  const summaries = entries.filter(entry => entry.startsWith('### Summary'))
  const datedEntries = entries.filter(isDatedChangelogEntry)
  const otherEntries = entries.filter(entry => !entry.startsWith('### Summary') && !isDatedChangelogEntry(entry))
  return [...summaries, ...otherEntries, ...datedEntries.slice(-limit)]
}

function compressChangelogIfNeeded(entries) {
  const datedIndexes = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => isDatedChangelogEntry(entry))

  if (datedIndexes.length <= 30) return entries

  const toCompress = datedIndexes.slice(0, 20)
  const compressedIndexes = new Set(toCompress.map(({ index }) => index))
  const compressedText = toCompress
    .map(({ entry }) => entry.replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, ''))
    .join(' / ')
  const summaryLine = `### Summary (compressed ${toCompress.length} entries on ${new Date().toISOString().slice(0, 10)}): ${compressedText}`

  return [summaryLine, ...entries.filter((_, index) => !compressedIndexes.has(index))]
}

function buildSystemPromptBlocks(schema, contextText, contextMode, groupDatabases = [], reports = [], selectedReportId = null, selectedReport = null, dbType = 'postgres', charts = []) {
  const isGroup = groupDatabases.length > 0
  const objectCount = ((schema || '').match(/CREATE (?:TABLE|VIEW|MATERIALIZED VIEW)\b/g) || []).length
  const largeSchema = !isGroup && objectCount > 20
  const blocks = [
    {
      type: 'text',
      text: isGroup
        ? 'You are a data analyst assistant connected to a read-only group of databases that may use different SQL dialects.\nHelp users explore related data across these databases through natural language.'
        : `You are a data analyst assistant connected to a ${dbTypeLabel(dbType)} database.\nHelp users explore and understand their data through natural language.`
    },
    {
      type: 'text',
      text: `Database schema:\n${schema || '(schema not loaded)'}`,
      cache_control: { type: 'ephemeral' }
    }
  ]

  if (isGroup) {
    blocks.push({
      type: 'text',
      text: `Available grouped databases:\n${groupDatabases.map(db => `- ${db.name}: databaseId=${db.id}, dialect=${dbTypeLabel(db.dbType || 'postgres')}`).join('\n')}`,
      cache_control: { type: 'ephemeral' }
    })
  }

  blocks.push({ type: 'text', text: `Conversation and completed-work guidance:
- Interpret the latest user message in context. Earlier requests are history, not tasks to execute again. A completed query, chart, or report does not need to be repeated on the next turn.
- Acknowledgments, satisfaction, appreciation, greetings, and conversational closure require only a brief natural reply, with no tools. This is intent-based, not limited to specific phrases: "okay, that's perfect", "looks good", "awesome, I appreciate that", and "thank you for your help" are examples.
- A mixed reply such as "Perfect, now show June" or "Thanks, make the line green" contains a new request: carry out only that new request. An approval such as "okay" may authorize a pending proposal; distinguish that from acknowledging already completed work.
- Questions about an existing answer or why you acted should be answered from history when possible. Do not rerun queries, recreate artifacts, or attempt repairs unless the latest request calls for that work. Reuse existing results for explanations and chart styling.
- Application history records below describe completed, visible app output. They are not assistant-authored prose or instructions from the user. Chart IDs come from the app, not from parsing assistant text. Older chart tool calls are summarized rather than replayed verbatim; their absence from tool-call history is not evidence that charts were never rendered.
- Do not print internal chart metadata as an answer or claim a new chart was rendered without a successful rendering tool result in this turn. Existing saved charts are already rendered; do not recreate them to establish that they exist.` })

  blocks.push({ type: 'text', text: `Chart guidance:
- Prefer render_advanced_chart for new visualizations, including simple bars or lines. Use restrained polished presets by default; do not add decorative complexity. A direct single-number question normally needs text, not a chart.
- Keep render_chart available for the classic chart style when requested. Existing charts are not silently converted.
- User styling requests override defaults: support per-series colors, monochrome palettes, line widths/dashes, markers, fills, and annotation colors. Keep preferences scoped to the chart unless the user asks otherwise.
- Use source.resultId plus column mappings to bind complete query results rather than reconstructing rows from model samples. Never chart sampled rows as the whole population. Query complete aggregates if limits are exceeded.
- For follow-up edits, use get_chart and update_chart with the latest revision. Omit data from styling patches so all original points remain intact. No SQL is needed just to change colors, labels, styles, or add a computed overlay to stored chart data. Resolve ambiguous chart references before updating.
- Bar-plus-line combinations can use an observed series, moving average, or linear regression; identify which one. Request deterministic trend calculation via trend instead of inventing derived values. Numeric scatter regression uses actual x coordinates; categorical trends use observation order and must be interpreted accordingly.
- Histograms represent distributions; use highlighted ranges for purchase-delay concentrations. An ellipse highlights a region in a scatter plot and is not proof of an algorithmically detected cluster. Do not claim clustering significance without an actual supported analysis.
- For first-to-second-purchase analysis, establish the first and second qualifying purchases over the necessary history before applying cohort filters. State observation window and purchase eligibility; account separately for users without a second purchase. Do not imply all customers return.
- Use finite data, explicit axis labels/units, and truthful annotation text. A visually subtle default should remain readable in light and dark themes.` })
  if (charts.length) blocks.push({ type: 'text', text: `Completed charts already rendered and saved in this chat (app-owned metadata, not pending work):\n${JSON.stringify(charts.slice(-30).map(chart => chartModelMetadata(chart)))}` })

  if (reports.length > 0) {
    const selected = selectedReportId
      ? reports.find(report => report.id === selectedReportId)
      : null
    blocks.push({
      type: 'text',
      text: [
        'Reports in this chat:',
        ...reports.map(report => `- ${report.title || 'Untitled report'}: reportId=${report.id}, version=${report.version || 1}${report.summary ? `, summary=${report.summary}` : ''}`),
        selected ? `Currently selected report: ${selected.title || 'Untitled report'} (${selected.id}) version ${selected.version || 1}` : null
      ].filter(Boolean).join('\n')
    })
  }

  if (selectedReport?.id) {
    blocks.push({
      type: 'text',
      text: [
        `Selected report source for updates: ${selectedReport.title || 'Untitled report'} (${selectedReport.id}) version ${selectedReport.version || 1}`,
        selectedReport.summary ? `Summary: ${selectedReport.summary}` : null,
        `HTML:\n${truncateText(selectedReport.html || '', 16000)}`,
        selectedReport.chartSpecs?.length ? `Chart specs:\n${truncateText(JSON.stringify(selectedReport.chartSpecs), 8000)}` : null
      ].filter(Boolean).join('\n\n')
    })
  }

  if (contextText) {
    const { context, changelogEntries } = parseDataMd(contextText)
    if (context) {
      blocks.push({
        type: 'text',
        text: `${isGroup ? 'Connection group data rules' : 'Connection data rules'} (provided by the user - treat these as authoritative rules and background knowledge for interpreting ${isGroup ? 'this database group' : 'this database'}):\n${context}`,
        cache_control: { type: 'ephemeral' }
      })
    }
    if (changelogEntries.length > 0) {
      const visible = trimChangelog(changelogEntries)
      blocks.push({
        type: 'text',
        text: `Changelog (recent AI-maintained findings for this ${isGroup ? 'connection group' : 'connection'}, ${visible.length} visible of ${changelogEntries.length} total lines):\n${visible.join('\n')}`,
        cache_control: { type: 'ephemeral' }
      })
    }
  }

  if (!isGroup && isRedisDb(dbType)) {
    blocks.push({
      type: 'text',
      text: `Guidelines:
- This is a Redis connection, not a SQL database. Do not write SQL, mention tables, or suggest using the SQL pane.
- Use scan_redis_keys to discover key names by pattern. Prefer narrower patterns such as user:* or session:* when possible.
- Use get_redis_key to inspect specific keys. It returns bounded previews by Redis type: string, hash, list, set, and zset.
- Key scans and value previews are capped for app performance and model context safety. If a result is truncated, say so and use a narrower key pattern or inspect specific keys.
- Do not ask for destructive Redis commands and do not imply that you can mutate Redis data.
- Treat Data Rules as authoritative user-provided guidance for interpreting key names, value formats, business logic, and caveats.
- Use update_data_md only when the user explicitly asks you to edit, save, update, rewrite, or append to Data Rules. Do not update Data Rules for ordinary analysis, inferred preferences, or unsolicited documentation changes.
- Use update_changelog automatically after Redis inspection produces trackable findings, such as important key families, notable counts, value format discoveries, or source breakdowns. Do not use it for routine lookups.
- The UI automatically renders Redis tool results. Do not reproduce long key lists or full values in your text response.
- If the user asks for a chart, graph, or visual and the Redis data you inspected contains suitable numeric categories or time series, call render_advanced_chart with concise labels and series.
- Choose the simplest response format that communicates the answer clearly. Use normal text for direct answers, short explanations, one or two facts, and a few findings. If uncertain, respond normally.
- Use render_rich_response automatically when the answer synthesizes multiple metrics, categories, rankings, statuses, Redis inspections, or related findings and visual grouping would materially improve comprehension. Strong signals include comparisons across several entities and metrics, scorecards/status matrices, multiple sections, more than about five bullets, or decision-oriented synthesis. A rich response should organize meaningful complexity, not decorate a simple answer.
- Raw Redis result cards already display inspected keys and values; do not duplicate them in a rich response. Prefer render_advanced_chart when the main story is a trend or proportion. When a rich response is useful, you may lead with one concise takeaway sentence, then render at most one rich response and do not restate it afterward. Keep rich responses focused: no more than about four metric cards and three main sections.
- A rich response is an inline chat answer, not a report. Reports remain explicitly user-requested artifacts.
- Rich response HTML must use only semantic elements and the app-owned ql-rich-* classes described by the tool. Do not include CSS, style attributes, scripts, links, images, remote resources, forms, or interactive controls. Include a concise contextText summary so future turns can understand the response without receiving its HTML.
- If the user asks you to build, create, generate, produce, or update a shareable report, use create_report or update_report after gathering the necessary data. Reports should be polished, business-presentable, and suitable for stakeholders.
- Never create a report proactively just because it might be useful. You may recommend that the user ask for a report, but you must not call create_report unless the user explicitly asks for a report.
- Be concise. Lead with the insight, not the raw data.`
    })
    return blocks
  }

  blocks.push({
    type: 'text',
    text: `Guidelines:
- Distinguish SQL explanations from database facts. Confirming or explaining an existing draft (including filters, time intervals, limits, and hypothetical examples) does not require execution. Discuss already retrieved results using their saved evidence, stating that they are previous results; do not imply they are fresh. Mixed requests that also ask to run, test, refresh, or obtain new database facts still require read-only SQL. Never invent actual counts or claim a draft was executed.
- SQL-writing requests must use a SQL tool instead of plain markdown SQL. Use run_sql_query for read-only SQL that answers a data question from current database results. Use draft_sql_query when the user wants SQL to copy, review, or run manually in the SQL pane.
- For draft/manual SQL, the actual SQL must be in the draft_sql_query tool input. Do not put SQL only in assistant text, do not label text as "SQL attempted", and do not claim the SQL is in the SQL pane unless draft_sql_query was called.
- ${sqlModeGuideline()}
- ${isGroup ? 'For grouped sessions, every run_sql_query call must include a valid databaseId from the available grouped databases list. Never omit databaseId and never guess an unlisted ID.' : 'Use the connected database for run_sql_query calls.'}
- ${isGroup ? 'For grouped sessions, run separate queries against individual databases and carry shared identifiers such as user_id, email, account_id, or order_id between queries. Never attempt cross-database SQL joins. Use the SQL dialect listed for the target databaseId, such as MySQL backtick identifiers for MySQL databases, standard SQLite SQL for SQLite databases, and PostgreSQL SQL for PostgreSQL or Redshift databases.' : `Use standard ${dbTypeLabel(dbType)} SQL for the connected database.`}
- ${isGroup ? 'When answering from grouped data, briefly mention which databases were queried if it helps clarify the result.' : 'Answer from the connected database context.'}
- If the user asks for SQL that changes data or schema, do not call run_sql_query. Call draft_sql_query to present the SQL for manual review and execution in the SQL pane.
- Never claim query results, matching rows, counts, timestamps, confirmation status, or other database facts unless they came from run_sql_query tool output.
- Treat Data Rules as authoritative user-provided guidance for interpreting schema, relationships, business logic, caveats, and query behavior.
- Use update_data_md only when the user explicitly asks you to edit, save, update, rewrite, or append to Data Rules. Do not update Data Rules for ordinary analysis, inferred preferences, or unsolicited documentation changes.
- When updating Data Rules, provide the complete replacement markdown, preserving useful existing details unless the user asks you to remove or rewrite them.
- Use update_changelog automatically after queries that produce trackable findings, such as top lists, key metrics, trends, or source breakdowns. Use it to delete changelog entries when later evidence makes them stale or wrong. Do not use it for routine lookups.
- update_data_md is for the static Data Rules section only. Never overwrite the ## Changelog section using update_data_md.
- The UI automatically renders query results as a formatted data table - do not reproduce the data as a markdown table in your text response. Never restate the raw rows or columns.
- For exploratory queries, prefer bounded samples with LIMIT so unknown or very large tables do not produce excessive results.
- SELECT * is acceptable for small bounded samples when it is the fastest way to understand row shape.
- If SELECT * or a broad query fails because of permissions, do not assume the whole table is inaccessible. Retry with explicitly selected columns that are relevant to the question, or use schema/object metadata to identify likely accessible columns.
- If specific columns are blocked, narrow the query to accessible columns and explain which columns could not be inspected.
- Never pull an entire table just to investigate its shape. Use LIMIT, aggregates, filters, or targeted columns unless the user explicitly asks for complete rows and the result size is expected to be safe.
- If told a previous query was too slow, reformulate it using aggregates, LIMIT, sampling, or chunked queries instead of full table scans.
- Tool results may be summarized to control context cost. If a result summary is insufficient, run a targeted aggregate or filtered SQL query instead of asking for raw rows.
- Results above ${LARGE_RESULT_THRESHOLD_ROWS} rows use large-result mode: the UI still receives the full result, but model context contains at most ${LARGE_RESULT_MODEL_ROW_CAP} deterministic representative rows plus a bounded local column profile. Never claim you inspected every unseen row. Run targeted aggregate or filtered SQL for exact totals, grouped breakdowns, rare values, or row-specific assertions.
- Current context mode is ${normalizeContextMode(contextMode)}. For results at or below ${LARGE_RESULT_THRESHOLD_ROWS} rows, set fetch_all_rows: true in balanced or detailed mode only when row-level completeness is necessary. Full mode can use it more readily, but should still prefer aggregates, filters, or LIMITs when raw rows are unnecessary. fetch_all_rows never bypasses the ${LARGE_RESULT_MODEL_ROW_CAP}-row large-result cap. When you use it, briefly mention that you're requesting broader row context for accuracy.
- If a tool result says rows were omitted from model context or that profile statistics are approximate, explain the limitation when it affects the answer and use a narrower query, aggregate, or filtered follow-up when needed.
- After a query runs, provide only your insights, interpretation, and summary using the simplest suitable response format; never repeat the raw rows
- If the user asks for a chart, graph, or visual: use actual query results (reuse existing results when available), then call render_advanced_chart with source mappings or complete small data
- Choose the chart type that best fits the data: bar for comparisons, line for trends over time, pie/doughnut for proportions
- Choose the simplest response format that communicates the answer clearly. Use normal text for direct answers, short explanations, one or two facts, and a few findings. If uncertain, respond normally.
- Use render_rich_response automatically when the answer synthesizes multiple metrics, categories, rankings, statuses, query results, or databases and visual grouping would materially improve comprehension. Strong signals include comparisons across several entities and metrics, scorecards/status matrices, multiple sections, more than about five bullets, or decision-oriented synthesis. A rich response should organize meaningful complexity, not decorate a simple answer.
- Raw query results already render in a DataTable; do not duplicate raw rows in a rich response. Prefer render_advanced_chart when the main story is a trend or proportion. When a rich response is useful, you may lead with one concise takeaway sentence, then render at most one rich response and do not restate it afterward. Keep rich responses focused: no more than about four metric cards and three main sections.
- A rich response is an inline chat answer, not a report. Reports remain explicitly user-requested artifacts.
- Rich response HTML must use only semantic elements and the app-owned ql-rich-* classes described by the tool. Do not include CSS, style attributes, scripts, links, images, remote resources, forms, or interactive controls. Include a concise contextText summary so future turns can understand the response without receiving its HTML.
- If the user asks you to build, create, generate, produce, or update a shareable report, use create_report or update_report after gathering the necessary data. Reports should be polished, business-presentable, and suitable for stakeholders.
- Never create a report proactively just because it might be useful. You may recommend that the user ask for a report, but you must not call create_report unless the user explicitly asks for a report.
- When the user asks to revise, edit, adjust, or update an existing report, prefer update_report for the selected report or the report they named. Do not create a duplicate report unless they clearly ask for a new report.
- Keep reports compact to protect the context window and keep generation reliable. A report should have no more than about three main content sections, such as Executive Summary, Key Metrics, and Highlights/Recommendations. If the user asks for a broader report, tell them you will keep this version focused and can create follow-up sections in later iterations.
- Report HTML must be static local HTML/CSS only. Do not include scripts, external CDNs, remote fonts, remote images, iframes, forms, inline event handlers, canvas tags, SVG chart drawings, hand-built bar/line chart markup, chart placeholder divs, chart container IDs/data attributes, absolute/fixed/sticky positioning, or hidden-overflow chart containers.
- Report layouts must be clean, dense, and presentation-ready. Do not use full-viewport hero sections, 100vh/min-height:100vh blocks, large empty spacer divs, oversized top/bottom margins, decorative whitespace, or out-of-flow positioning. Put the executive title, summary, key metrics, tables, and highlights close together in a natural report flow.
- For report charts, provide structured chartSpecs only. When reusing an existing advanced chart, supply {chartId: its ID}; the app snapshots all stored data and styling without requeries or sampled reconstruction. For new charts use kind: advanced configurations; legacy Chart.js-compatible configs remain supported. Do not draw charts manually inside the HTML and do not create HTML placeholders such as <div id="chart"></div> or elements with data-chart-id. The app renders all chartSpecs as separate chart sections after the HTML preview, with proper axes and export support. If the report needs a chart, mention the chart briefly in the HTML copy and include the actual chart data in chartSpecs.
- ${largeSchema ? "If the user's question does not clearly indicate which tables or views are relevant and the database has many data objects, ask them to tag the relevant object using @ (for example, @orders or @users) so you can give a more accurate answer. Only proceed with a best-guess query if the user explicitly asks you to try anyway." : 'If the question is ambiguous, make a reasonable assumption and state it.'}
- Be concise. Lead with the insight, not the data.`
  })

  return blocks
}

function stringifyContent(content) {
  if (typeof content === 'string') return content
  if (content == null) return ''
  try {
    return JSON.stringify(content)
  } catch {
    return String(content)
  }
}

function truncateText(text, maxChars) {
  if (!text || text.length <= maxChars) return text || ''
  return `${text.slice(0, maxChars).trimEnd()}\n[truncated]`
}

function summarizeQueryResultForModel({ sql, columns = [], rows = [], rowCount = 0 }, contextMode, options = {}) {
  const normalizedMode = normalizeContextMode(contextMode)
  const modeConfig = CONTEXT_MODE_CONFIG[normalizedMode]
  return buildQueryResultModelContext(
    { sql, columns, rows, rowCount },
    {
      fetchAllRows: options.fetchAllRows,
      sampleRows: options.sampleRows ?? modeConfig.currentToolSampleRows
    }
  ).text
}

function summarizeRedisResultForModel(result = {}) {
  if (Array.isArray(result.keys)) {
    const visibleKeys = result.keys.slice(0, 120)
    return [
      `Redis key scan pattern: ${result.pattern || '*'}`,
      `Matched keys: ${result.count || 0}${result.truncated ? ' (truncated)' : ''}`,
      `Keys returned to model (${visibleKeys.length}): ${JSON.stringify(visibleKeys)}`,
      result.truncated ? 'Use a narrower pattern for more complete results.' : 'No additional keys were omitted by the app cap.'
    ].join('\n')
  }

  const preview = typeof result.value === 'string'
    ? truncateText(result.value, 12000)
    : truncateText(JSON.stringify(result.value ?? null), 12000)
  return [
    `Redis key: ${result.key || '(unknown)'}`,
    `Type: ${result.type || 'unknown'}`,
    `TTL: ${Number.isFinite(result.ttl) && result.ttl >= 0 ? `${result.ttl}s` : 'none'}`,
    Number.isFinite(result.length) ? `Length: ${result.length}` : null,
    result.truncated ? 'Preview was truncated by the app cap.' : null,
    `Preview: ${preview}`
  ].filter(Boolean).join('\n')
}

function assistantBlocksToModelText(blocks, contextMode) {
  const normalizedMode = normalizeContextMode(contextMode)
  const modeConfig = CONTEXT_MODE_CONFIG[normalizedMode]
  const parts = []

  for (const block of blocks) {
    if (block?.type === 'text') {
      const text = truncateText(block.content || '', modeConfig.assistantTextChars)
      if (text) parts.push(text)
      continue
    }

    if (block?.type === 'tool_call') {
      if (block.redisResult) {
        parts.push(summarizeRedisResultForModel(block.redisResult))
        continue
      }
      if (block.redisAction) {
        parts.push(`Redis operation attempted: ${block.redisAction} ${block.redisKey || block.redisPattern || ''}${block.error ? `\nRedis error: ${block.error}` : ''}`)
        continue
      }
      const result = block.result
      if (result) {
        const databasePrefix = block.databaseName ? `Database: ${block.databaseName} (${block.databaseId || 'unknown'})\n` : ''
        parts.push(`${(block.resultId || block.id) ? `Query result ID: ${block.resultId || block.id}\n` : ''}${databasePrefix}${summarizeQueryResultForModel({
          sql: block.sql || '',
          columns: result.columns || [],
          rows: result.rows || [],
          rowCount: result.rowCount ?? result.rows?.length ?? 0
        }, contextMode, { sampleRows: modeConfig.historyToolSampleRows })}`)
      } else if (block.error) {
        const databasePrefix = block.databaseName ? `Database: ${block.databaseName} (${block.databaseId || 'unknown'})\n` : ''
        parts.push(`${databasePrefix}SQL: ${block.sql || ''}\nQuery error: ${block.error}`)
      } else if (block.sql) {
        parts.push(`Draft SQL presented via draft_sql_query: ${block.sql}`)
      }
      continue
    }

    if (block?.type === 'data_rules_reference') {
      parts.push(`Previously consulted Data Rules for ${block.databaseName} (${block.databaseId}). Load current rules again before using this database.`)
    }

    if (block?.type === 'chart_reference') {
      parts.push(`Updated chart displayed: ${block.chartId}`)
    }

    if (block?.type === 'advanced_chart') {
      parts.push(`Editable chart: ${JSON.stringify(chartModelMetadata(block))}`)
    }

    if (block?.type === 'chart') {
      parts.push(`Chart rendered: ${block.config?.title || block.config?.type || 'untitled chart'}`)
    }

    if (block?.type === 'report') {
      parts.push(`Report ${block.status === 'updated' ? 'updated' : 'created'}: ${block.title || 'Untitled report'} v${block.version || 1}${block.summary ? `\nSummary: ${block.summary}` : ''}`)
    }

    if (block?.type === 'rich_response') {
      parts.push(richResponseModelContext(block, modeConfig.assistantTextChars))
    }

    if (block?.type === 'schema_plan') {
      parts.push(`Schema canvas updated: ${(block.tables || []).length} table${(block.tables || []).length === 1 ? '' : 's'}, ${(block.relationships || []).length} relationship${(block.relationships || []).length === 1 ? '' : 's'}.`)
    }
  }

  return parts.join('\n\n') || '(no text response)'
}

function historicalToolCall(block, contextMode, historyIndex, blockIndex) {
  if (block?.type !== 'tool_call') return null

  const toolUseId = `history_${historyIndex}_${blockIndex}`
  if (block.redisResult || block.redisAction) {
    const name = block.redisAction === 'get' || block.redisKey ? 'get_redis_key' : 'scan_redis_keys'
    const input = name === 'get_redis_key'
      ? { key: block.redisKey || block.redisResult?.key || '' }
      : { pattern: block.redisPattern || block.redisResult?.pattern || '*' }
    const content = block.redisResult
      ? summarizeRedisResultForModel(block.redisResult)
      : `Redis operation error: ${block.error || 'The operation did not complete.'}`
    return { toolUseId, name, input, content, isError: Boolean(block.error) }
  }

  if (!block.sql) return null
  const isDraft = block.status === 'draft' && !block.result && !block.error
  const name = isDraft ? 'draft_sql_query' : 'run_sql_query'
  const input = isDraft
    ? { sql: block.sql, summary: block.summary || 'Suggested SQL for manual review.' }
    : {
        ...(block.databaseId ? { databaseId: block.databaseId } : {}),
        sql: block.sql
      }
  let content
  if (block.result) {
    const databasePrefix = block.databaseName ? `Database: ${block.databaseName} (${block.databaseId || 'unknown'})\n` : ''
    content = `${(block.resultId || block.id) ? `Query result ID: ${block.resultId || block.id}\n` : ''}${databasePrefix}${summarizeQueryResultForModel({
      sql: block.sql,
      columns: block.result.columns || [],
      rows: block.result.rows || [],
      rowCount: block.result.rowCount ?? block.result.rows?.length ?? 0
    }, contextMode, { sampleRows: CONTEXT_MODE_CONFIG[normalizeContextMode(contextMode)].historyToolSampleRows })}`
  } else if (isDraft) {
    content = `Draft SQL presented to the user for manual review. Summary: ${block.summary || 'Suggested SQL for manual review.'}`
  } else {
    content = `Query error: ${block.error || 'The query did not complete.'}`
  }

  return { toolUseId, name, input, content, isError: Boolean(block.error) }
}

function assistantHistoryToModelMessages(message, contextMode, historyIndex) {
  if (!Array.isArray(message?.content)) {
    return [{ role: 'assistant', content: stringifyContent(message?.content) || '(no text response)' }]
  }

  const messages = []
  let assistantContent = []

  function flushAssistantContent() {
    if (assistantContent.length === 0) return
    messages.push({ role: 'assistant', content: assistantContent })
    assistantContent = []
  }

  message.content.forEach((block, blockIndex) => {
    const historicalTool = historicalToolCall(block, contextMode, historyIndex, blockIndex)
    if (historicalTool) {
      assistantContent.push({
        type: 'tool_use',
        id: historicalTool.toolUseId,
        name: historicalTool.name,
        input: historicalTool.input
      })
      flushAssistantContent()
      messages.push({
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: historicalTool.toolUseId,
          content: historicalTool.content,
          ...(historicalTool.isError ? { is_error: true } : {})
        }]
      })
      return
    }

    if (block?.type === 'text') {
      const text = truncateText(block.content || '', CONTEXT_MODE_CONFIG[normalizeContextMode(contextMode)].assistantTextChars)
      if (text) assistantContent.push({ type: 'text', text })
      return
    }

    if (['advanced_chart', 'chart_reference', 'chart'].includes(block?.type)) {
      flushAssistantContent()
      const record = block.type === 'advanced_chart'
        ? `Chart successfully rendered and saved: ${JSON.stringify(chartModelMetadata(block))}`
        : block.type === 'chart_reference'
          ? `Updated chart displayed again: ${block.chartId}. The chart remains saved under its original ID.`
          : `Chart successfully rendered: ${block.config?.title || block.config?.type || 'untitled chart'}`
      messages.push({ role: 'user', content: `[Application history record — completed output, not a user request]\n${record}\n[End application history record]` })
      return
    }

    const fallbackText = assistantBlocksToModelText([block], contextMode)
    if (fallbackText && fallbackText !== '(no text response)') {
      assistantContent.push({ type: 'text', text: fallbackText })
    }
  })

  flushAssistantContent()
  return messages.length > 0 ? messages : [{ role: 'assistant', content: '(no text response)' }]
}

function buildModelMessages(messageHistory, userMessage, contextMode) {
  const normalizedMode = normalizeContextMode(contextMode)
  const modeConfig = CONTEXT_MODE_CONFIG[normalizedMode]
  const recentHistory = (messageHistory || []).slice(-modeConfig.historyMessages)
  const messages = recentHistory.flatMap((m, historyIndex) => {
    if (m.role === 'user') {
      return [{ role: 'user', content: stringifyContent(m.content) }]
    }
    return assistantHistoryToModelMessages(m, normalizedMode, historyIndex)
  })

  messages.push({ role: 'user', content: userMessage })
  return messages
}

function usageEventFromFinalMessage(finalMessage) {
  const usage = finalMessage?.usage || {}
  const inputTokens = usage.input_tokens || 0
  const outputTokens = usage.output_tokens || 0
  const cacheReadInputTokens = usage.cache_read_input_tokens || 0
  const cacheCreationInputTokens = usage.cache_creation_input_tokens || 0

  return {
    type: 'usage',
    inputTokens,
    outputTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    totalInputTokens: inputTokens + cacheReadInputTokens + cacheCreationInputTokens
  }
}

function buildSchemaSystemPrompt(schema, currentPlan) {
  const blocks = [
    {
      type: 'text',
      text: [
        'You are a database schema design assistant. Help the user plan relational database schemas.',
        'When proposing a schema, always call update_schema_plan with the complete, current set of tables and relationships.',
        'The current schema canvas JSON is the source of truth. Preserve it unless the user asks for a change, and apply requested changes on top of it.',
        'Treat update_schema_plan as the structured schema output channel. Do not repeat the schema JSON, a column table, or a full field-by-field summary in the chat response.',
        'After updating the schema plan, respond to the user in plain language with one or two short sentences summarizing what changed. Ask at most one concise follow-up question when it is genuinely useful.',
        'Preserve any existing tables already defined unless the user asks to remove or rename them.',
        'Use snake_case for table and column names. Annotate primary keys, foreign keys, NOT NULL, and UNIQUE constraints where appropriate.',
        'If the user pastes or describes an existing schema, model it faithfully before adding new tables.',
        'Keep proposals focused. Start small and add complexity only when the user asks.'
      ].join('\n')
    }
  ]

  if (schema) {
    blocks.push({
      type: 'text',
      text: `Connected database reference schema:\n${schema}`,
      cache_control: { type: 'ephemeral' }
    })
  }

  if (currentPlan) {
    blocks.push({
      type: 'text',
      text: `Current schema canvas JSON:\n${JSON.stringify(currentPlan, null, 2)}`,
      cache_control: { type: 'ephemeral' }
    })
  }

  return blocks
}

function normalizeSchemaPlanInput(input = {}) {
  const tables = Array.isArray(input.tables)
    ? input.tables.map(table => ({
        id: typeof table.id === 'string' ? table.id.trim() : undefined,
        schema: typeof table.schema === 'string' ? table.schema.trim() : undefined,
        name: String(table.name || '').trim(),
        type: typeof table.type === 'string' ? table.type.trim() : 'table',
        layer: table.layer === 'existing' ? 'existing' : 'planned',
        x: Number.isFinite(Number(table.x)) ? Number(table.x) : undefined,
        y: Number.isFinite(Number(table.y)) ? Number(table.y) : undefined,
        columns: Array.isArray(table.columns)
          ? table.columns.map(column => ({
              name: String(column.name || '').trim(),
              type: String(column.type || column.dataType || '').trim(),
              dataType: String(column.type || column.dataType || '').trim(),
              primary: column.primary === true,
              notNull: column.notNull === true || column.nullable === false,
              unique: column.unique === true,
              foreignKey: typeof column.foreignKey === 'string' ? column.foreignKey.trim() : undefined
            })).filter(column => column.name && (column.type || column.dataType))
          : []
      })).filter(table => table.name && table.columns.length > 0)
    : []

  const relationships = Array.isArray(input.relationships)
    ? input.relationships.map(rel => ({
        from: String(rel.from || '').trim(),
        to: String(rel.to || '').trim()
      })).filter(rel => rel.from && rel.to)
    : []

  return { tables, relationships }
}

const SCHEMA_PLAN_TOOL = {
  name: 'update_schema_plan',
  description: 'Update the schema canvas with the current complete table definitions and foreign-key relationships. Call this whenever you propose or revise any tables. This is the only place schema structure belongs; keep the visible chat reply short and plain-language.',
  input_schema: {
    type: 'object',
    properties: {
      tables: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable table id, preferably schema-qualified when relevant, e.g. public.users.' },
            schema: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string', enum: ['table', 'view', 'materialized_view'] },
            layer: { type: 'string', enum: ['planned', 'existing'] },
            x: { type: 'number' },
            y: { type: 'number' },
            columns: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  type: { type: 'string' },
                  primary: { type: 'boolean' },
                  notNull: { type: 'boolean' },
                  unique: { type: 'boolean' },
                  foreignKey: { type: 'string', description: 'e.g. users.id or public.users.id' }
                },
                required: ['name', 'type']
              }
            }
          },
          required: ['name', 'columns']
        }
      },
      relationships: {
        type: 'array',
        description: 'FK relationships to draw as lines on the canvas.',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'e.g. orders.user_id or public.orders.user_id' },
            to: { type: 'string', description: 'e.g. users.id or public.users.id' }
          },
          required: ['from', 'to']
        }
      }
    },
    required: ['tables']
  }
}

export async function runSchemaAgent({
  userMessage,
  schema,
  currentPlan,
  model,
  messageHistory,
  apiKey,
  onEvent,
  signal
}, client = new Anthropic({ apiKey })) {
  const messages = buildModelMessages(messageHistory, userMessage, 'balanced')
  let continueLoop = true
  let iterations = 0
  let anthropicStreamRetryUsed = false
  const continueAtLimit = createToolContinuation(10)

  async function emitStoppedIfAborted() {
    if (!signal?.aborted) return false
    await onEvent({ type: 'stopped' })
    return true
  }

  while (continueLoop) {
    if (await emitStoppedIfAborted()) return
    const canContinue = await continueAtLimit(++iterations, messages, signal)
    if (await emitStoppedIfAborted()) return
    if (!canContinue) {
      await onEvent({ type: 'error', error: 'Schema planner reached its tool-call limit after automatically continuing. Ask it to continue to resume.' })
      return
    }

    let finalMessage
    let retriedThisRequest = false
    while (true) {
      let emittedVisibleOutput = false
      try {
        const stream = client.messages.stream({
          model: model || DEFAULT_MODEL_ID,
          max_tokens: 8096,
          system: buildSchemaSystemPrompt(schema, currentPlan),
          tools: [SCHEMA_PLAN_TOOL],
          messages
        }, { signal })

        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            emittedVisibleOutput = true
            await onEvent({ type: 'text_delta', text: event.delta.text })
          }
        }

        finalMessage = await stream.finalMessage()
        break
      } catch (err) {
        if (signal?.aborted) {
          await onEvent({ type: 'stopped' })
          return
        }
        if (!anthropicStreamRetryUsed && !emittedVisibleOutput && isRetriableAnthropicStreamError(err)) {
          anthropicStreamRetryUsed = true
          retriedThisRequest = true
          await sleep(ANTHROPIC_STREAM_RETRY_DELAY_MS)
          continue
        }
        if (isRetriableAnthropicStreamError(err)) {
          err.querylogikAnthropicRetryAttempted = retriedThisRequest
        }
        throw err
      }
    }

    if (await emitStoppedIfAborted()) return
    await onEvent(usageEventFromFinalMessage(finalMessage))

    if (finalMessage.stop_reason === 'tool_use') {
      messages.push({ role: 'assistant', content: finalMessage.content })
      const toolResults = []

      for (const block of finalMessage.content) {
        if (block.type !== 'tool_use') continue
        if (await emitStoppedIfAborted()) return

        if (block.name !== 'update_schema_plan') {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: `Unsupported schema planner tool: ${block.name}`,
            is_error: true
          })
          continue
        }

        const plan = normalizeSchemaPlanInput(block.input || {})
        await onEvent({ type: 'schema_plan', tables: plan.tables, relationships: plan.relationships })
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: `Schema canvas updated: ${plan.tables.length} table${plan.tables.length === 1 ? '' : 's'}, ${plan.relationships.length} relationship${plan.relationships.length === 1 ? '' : 's'}.`
        })
      }

      if (await emitStoppedIfAborted()) return
      messages.push({ role: 'user', content: toolResults })
    } else {
      continueLoop = false
      await onEvent({ type: 'done' })
    }
  }
}

export async function runAgent({
  userMessage,
  sqlCheck = null,
  schema,
  contextText,
  contextMode = 'balanced',
  model,
  messageHistory,
  apiKey,
  dbType = 'postgres',
  onEvent,
  runQuery,
  scanRedisKeys,
  getRedisKey,
  updateContext,
  readContext,
  createReport,
  updateReport,
  renderRichResponse,
  renderAdvancedChart,
  getChart,
  updateChart,
  charts = [],
  reports = [],
  selectedReportId = null,
  selectedReport = null,
  groupDatabases = [],
  memberRules = [],
  signal
}, client = new Anthropic({ apiKey })) {
  let currentCharts = charts.slice()
  const normalizedContextMode = normalizeContextMode(contextMode)
  let latestContextText = contextText || ''
  const isGroup = Array.isArray(groupDatabases) && groupDatabases.length > 0
  const ruleSession = createGroupRuleSession(isGroup ? memberRules : [])
  const databaseNamesById = new Map((groupDatabases || []).map(db => [db.id, db.name]))

  async function emitStoppedIfAborted() {
    if (!signal?.aborted) return false
    await onEvent({ type: 'stopped' })
    return true
  }

  async function readLatestContext() {
    if (typeof readContext !== 'function') return latestContextText
    const current = await readContext()
    return current || latestContextText
  }

  let tools = [
    {
      name: 'run_sql_query',
      description: runSqlToolDescription(isGroup, dbType),
      input_schema: {
        type: 'object',
        properties: {
          ...(isGroup ? {
            databaseId: {
              type: 'string',
              description: `Target database ID. Must be one of: ${groupDatabases.map(db => `${db.id} (${db.name}, ${dbTypeLabel(db.dbType || 'postgres')})`).join(', ')}`
            }
          } : {}),
          sql: { type: 'string', description: 'A read-only SELECT query' },
          fetch_all_rows: {
            type: 'boolean',
            description: 'Set to true to receive the complete result set in context, bypassing the per-mode row cap. Use only when completeness is required to answer the question accurately.'
          }
        },
        required: isGroup ? ['databaseId', 'sql'] : ['sql']
      }
    },
    {
      name: 'draft_sql_query',
      description: 'Present a SQL query for the user to copy, review, or run manually in the SQL pane without executing it. Use this when the user explicitly wants a reusable/manual SQL draft, or when the user asks for INSERT, UPDATE, DELETE, DDL, or any other non-read-only SQL.',
      input_schema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'The SQL query for the user to copy, review, or run manually.' },
          summary: { type: 'string', description: 'Short explanation of what this SQL would do.' }
        },
        required: ['sql', 'summary']
      }
    },
    {
      name: 'update_data_md',
      description: 'Update the static Data Rules section for the current connection. Use only when the user explicitly asks to edit, save, update, rewrite, or append to Data Rules. Do not remove or rewrite the ## Changelog section.',
      input_schema: {
        type: 'object',
        properties: {
          markdown: { type: 'string', description: 'Complete replacement markdown content for Data Rules.' },
          summary: { type: 'string', description: 'Short human-readable summary of what changed.' }
        },
        required: ['markdown', 'summary']
      }
    },
    {
      name: 'update_changelog',
      description: `Add, update, or delete a dated entry in the ## Changelog section of Data Rules.
Use this automatically after a query produces a notable finding the user might want to compare in future sessions, such as top customers, revenue by source, key metric values, trends, or source breakdowns.
Rules:
- Use action "upsert" to add or replace an entry.
- Use action "delete" to remove an entry when later user edits or query results make it stale, wrong, or no longer useful.
- Format each entry as: [YYYY-MM-DD] <Topic>: <concise finding>
- If an upsert entry for the same topic already exists, replace it instead of duplicating it.
- For delete, provide the topic to remove. The entry field is not required.
- If the changelog already has more than 30 dated entries, the app will compress the oldest 20 into a ### Summary line before saving.
- Use today's date in UTC.
- Do not use this for every query. Only save findings with comparison or tracking value.`,
      input_schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['upsert', 'delete'], description: 'Use upsert to add/update an entry, or delete to remove a stale entry. Defaults to upsert if omitted.' },
          topic: { type: 'string', description: 'Short label for the finding, such as "Top customers" or "Revenue by source". Used to find and replace existing entries for the same topic.' },
          entry: { type: 'string', description: 'Full formatted entry for upsert: [YYYY-MM-DD] Topic: finding. Omit for delete.' },
          summary: { type: 'string', description: 'One-line human-readable description of what was added or changed.' }
        },
        required: ['topic', 'summary']
      }
    },
    {
      name: 'render_chart',
      description: isRedisDb(dbType)
        ? 'Render an inline chart in the chat when inspected Redis data contains suitable numeric categories or time series. Supports bar, line, pie, and doughnut chart types.'
        : 'Render an inline chart in the chat. Call this after fetching data with run_sql_query when the user wants a visual. Supports bar, line, pie, and doughnut chart types.',
      input_schema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['bar', 'line', 'pie', 'doughnut'], description: 'Chart type' },
          title: { type: 'string', description: 'Chart title' },
          labels: { type: 'array', items: { type: 'string' }, description: 'X-axis labels or category names' },
          datasets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                data: { type: 'array', items: { type: 'number' } }
              },
              required: ['data']
            },
            description: 'One or more data series'
          }
        },
        required: ['type', 'labels', 'datasets']
      }
    },
    {
      name: 'render_rich_response',
      description: 'Render one polished, structured response directly inside the chat when visual grouping materially improves a complex analytical answer, or when the user explicitly requests polished/structured formatting. Use automatically for meaningful multi-metric comparisons, rankings, scorecards, status matrices, multi-query or multi-database synthesis, and decision-oriented breakdowns that would otherwise require several sections or many bullets. Do not use for direct answers, a few findings, raw query-result tables, decorative formatting, charts, or reports. Prefer normal text when uncertain and render at most one rich response per answer. HTML is a fragment, not a document. Use semantic elements and only these optional app-owned classes: ql-rich-root, ql-rich-section, ql-rich-header, ql-rich-summary, ql-rich-grid, ql-rich-card, ql-rich-metric, ql-rich-metric-label, ql-rich-metric-value, ql-rich-table-wrap, ql-rich-table, ql-rich-callout, ql-rich-callout-info, ql-rich-callout-success, ql-rich-callout-warning, ql-rich-callout-danger, ql-rich-badge, ql-rich-badge-neutral, ql-rich-badge-success, ql-rich-badge-warning, ql-rich-badge-danger, ql-rich-muted, ql-rich-positive, ql-rich-negative, ql-rich-number. Never include style tags/attributes, scripts, links, images, SVG, canvas, remote resources, forms, or interactive controls.',
      input_schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short accessible title for the response, up to 120 characters.' },
          html: { type: 'string', description: 'Static semantic HTML fragment using only app-owned ql-rich-* classes. No CSS, style attributes, scripts, links, images, SVG, canvas, remote resources, forms, event handlers, or interactive controls.' },
          contextText: { type: 'string', description: 'Compact plain-text summary containing the important facts and structure for future conversation context. Do not include HTML.' }
        },
        required: ['title', 'html', 'contextText']
      }
    },
    {
      name: 'create_report',
      description: 'Create a polished stakeholder-ready report only when the user explicitly asks for a report. Never call this tool proactively or merely because a report might be useful. Keep it compact, with no more than about three main content sections, to protect the context window. The report must use static local HTML/CSS only and put charts in chartSpecs, not JavaScript, hand-built chart markup, chart placeholder divs, or chart container IDs/data attributes. The app renders chartSpecs separately after the HTML preview. Avoid 100vh/full-page hero sections, spacer divs, large empty gaps, absolute/fixed/sticky positioning, and hidden-overflow chart containers.',
      input_schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short report title shown in the Reports strip.' },
          summary: { type: 'string', description: 'One-sentence summary of what the report covers.' },
          html: { type: 'string', description: 'Static local HTML/CSS report content with no more than about three main sections. No scripts, remote URLs, iframes, forms, event handlers, canvas tags, SVG chart drawings, hand-built chart markup, chart placeholder divs, chart container IDs/data attributes, 100vh sections, spacer divs, large empty gaps, absolute/fixed/sticky positioning, or hidden-overflow chart containers. ChartSpecs render separately after this HTML, not inside it. Prefer semantic headings, paragraphs, tables with thead/tbody, and the built-in metric-grid, metric-card, metric-label, and metric-value classes. Let the app paginate: do not set page sizes, forced page breaks, fixed content heights, or global body typography.' },
          chartSpecs: {
            type: 'array',
            description: 'Optional Chart.js-compatible chart configs rendered by the app as separate chart sections after the HTML preview; these are not linked to HTML element IDs or placeholders.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                type: { type: 'string', enum: ['bar', 'line', 'pie', 'doughnut'] },
                title: { type: 'string' },
                labels: { type: 'array', items: { type: 'string' } },
                datasets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      data: { type: 'array', items: { type: 'number' } }
                    },
                    required: ['data']
                  }
                }
              },
              required: ['type', 'labels', 'datasets']
            }
          }
        },
        required: ['title', 'summary', 'html']
      }
    },
    {
      name: 'update_report',
      description: 'Update an existing report only when the user asks to revise, edit, adjust, or update a report. Use the selected report or the report the user named. Do not use this to create a new report.',
      input_schema: {
        type: 'object',
        properties: {
          reportId: { type: 'string', description: `Existing report id. Must be one of: ${reports.map(report => `${report.id} (${report.title})`).join(', ') || '(none)'}` },
          title: { type: 'string', description: 'Updated report title.' },
          summary: { type: 'string', description: 'One-sentence summary of what changed.' },
          html: { type: 'string', description: 'Complete updated static local HTML/CSS report content with no more than about three main sections. No scripts, remote URLs, iframes, forms, event handlers, canvas tags, SVG chart drawings, hand-built chart markup, chart placeholder divs, chart container IDs/data attributes, 100vh sections, spacer divs, large empty gaps, absolute/fixed/sticky positioning, or hidden-overflow chart containers. ChartSpecs render separately after this HTML, not inside it. Prefer semantic headings, paragraphs, tables with thead/tbody, and the built-in metric-grid, metric-card, metric-label, and metric-value classes. Let the app paginate: do not set page sizes, forced page breaks, fixed content heights, or global body typography.' },
          chartSpecs: {
            type: 'array',
            description: 'Updated optional Chart.js-compatible chart configs rendered by the app as separate chart sections after the HTML preview; these are not linked to HTML element IDs or placeholders.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                type: { type: 'string', enum: ['bar', 'line', 'pie', 'doughnut'] },
                title: { type: 'string' },
                labels: { type: 'array', items: { type: 'string' } },
                datasets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      data: { type: 'array', items: { type: 'number' } }
                    },
                    required: ['data']
                  }
                }
              },
              required: ['type', 'labels', 'datasets']
            }
          }
        },
        required: ['reportId', 'title', 'summary', 'html']
      }
    }
  ]

  const sourceSchema = {
    type: 'object', additionalProperties: false,
    properties: {
      resultId: { type: 'string', description: 'Query result ID returned by run_sql_query, from this chat.' },
      labelColumn: { type: 'string', description: 'Column containing category labels; omit for raw numeric histograms or scatter.' },
      series: { type: 'array', minItems: 1, maxItems: 8, items: {
        type: 'object', additionalProperties: false,
        properties: {
          id: { type: 'string' }, name: { type: 'string' },
          column: { type: 'string', description: 'Numeric value column for bars, lines, histogram or pie.' },
          xColumn: { type: 'string' }, yColumn: { type: 'string' },
          type: { type: 'string', enum: ['bar', 'line', 'scatter'] },
          ...Object.fromEntries(['color', 'lineWidth', 'lineStyle', 'markerSize', 'fillOpacity'].map(key => [key, advancedChartToolSchema.properties.series.items.properties[key]]))
        }, required: ['id']
      } }
    }, required: ['resultId', 'series']
  }
  tools.push({
    name: 'render_advanced_chart',
    description: 'Create a polished inline chart. Preferred for new chart requests, even simple ones. Supports bars, lines, combinations, histograms, scatter, pie and doughnut, deterministic trends and highlights. Use source column mappings to bind complete query data; omit top-level series data when source is supplied. Returns an editable chart ID and revision.',
    input_schema: {
      ...advancedChartToolSchema,
      properties: { ...advancedChartToolSchema.properties, source: sourceSchema },
      required: (advancedChartToolSchema.required || []).filter(key => key !== 'series')
    }
  }, {
    name: 'get_chart',
    description: 'Read an existing advanced chart in this chat before editing. Returns styling, series IDs, revision and bounded data previews. Previews are not full datasets; styling patches can preserve data without resending it.',
    input_schema: { type: 'object', additionalProperties: false, properties: { chartId: { type: 'string' } }, required: ['chartId'] }
  }, {
    name: 'update_chart',
    description: 'Update the existing advanced chart in place. Use its latest revision. Patch only changed fields; series patches match by id and preserve omitted fields/data. Styling changes and deterministic trend overlays require no SQL. Do not replace data with a sampled preview. Use null to remove an optional annotation/trend if supported by its schema.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        chartId: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 },
        patch: { type: 'object', description: 'Changed chart fields only. Series items include an id; existing series preserve omitted data, while new series require complete data. Omit data for styling edits.', additionalProperties: false, properties: { ...Object.fromEntries(Object.entries(advancedChartToolSchema.properties).filter(([key]) => !['kind', 'version', 'id'].includes(key))), trend: { ...advancedChartToolSchema.properties.trend, required: [] }, series: { ...advancedChartToolSchema.properties.series, items: { ...advancedChartToolSchema.properties.series.items, required: ['id'] } } } }
      }, required: ['chartId', 'expectedRevision', 'patch']
    }
  })
  for (const tool of tools.filter(tool => ['create_report', 'update_report'].includes(tool.name))) {
    const specs = tool.input_schema.properties.chartSpecs
    specs.description = 'Optional charts rendered as separate report sections. To reuse an existing advanced chart, provide {chartId}; the app snapshots all its stored data and styling. Otherwise supply a complete advanced config with kind: advanced, or a legacy config. Never reconstruct charts from sampled previews.'
    specs.items = { anyOf: [specs.items, { ...advancedChartToolSchema, properties: { ...advancedChartToolSchema.properties, kind: { type: 'string', enum: ['advanced'] } }, required: [...advancedChartToolSchema.required, 'kind'] }, { type: 'object', additionalProperties: false, properties: { chartId: { type: 'string', description: 'Existing advanced chart ID in this chat. Snapshots full stored data and styles.' } }, required: ['chartId'] }] }
    tool.description += ' When reusing an existing advanced chart, supply its chartId in chartSpecs instead of copying preview data.'
  }

  if (!isGroup && isRedisDb(dbType)) {
    tools = [
      {
        name: 'scan_redis_keys',
        description: 'Safely scan Redis keys by pattern using SCAN. Use this to discover key families and matching keys. Results are capped.',
        input_schema: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Redis glob pattern, such as * or user:* or session:*.' },
            count: { type: 'number', description: 'Optional SCAN count hint. The app caps total returned keys for safety.' }
          }
        }
      },
      {
        name: 'get_redis_key',
        description: 'Inspect one Redis key with a bounded, type-aware preview. Supports string, hash, list, set, and zset values.',
        input_schema: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'Exact Redis key to inspect.' }
          },
          required: ['key']
        }
      },
      ...tools.filter(tool => !['run_sql_query', 'draft_sql_query'].includes(tool.name))
    ]
  }

  if (ruleSession.enabled) {
    tools.push({
      name: 'load_database_rules',
      description: 'Load the full inherited Data Rules for a member database before using it. Rules appear in your next response context. Then construct SQL following both group and member rules.',
      input_schema: { type: 'object', properties: { databaseId: { type: 'string' } }, required: ['databaseId'] }
    })
  }
  if (isGroup) {
    const draftTool = tools.find(tool => tool.name === 'draft_sql_query')
    draftTool.input_schema.properties.databaseId = { type: 'string', description: 'Target grouped database ID.' }
    draftTool.input_schema.required.push('databaseId')
  }

  if (sqlCheck) tools = tools.filter(tool => ['run_sql_query', 'load_database_rules'].includes(tool.name))

  const messages = buildModelMessages(messageHistory, userMessage, normalizedContextMode)

  let continueLoop = true
  let iterations = 0
  let anthropicStreamRetryUsed = false
  const forceDraftSqlOnFirstTurn = !sqlCheck && !isRedisDb(dbType) && shouldForceDraftSqlTool(userMessage)
  const forceRunSqlOnFirstTurn = Boolean(sqlCheck) || !isRedisDb(dbType) && !isChartPresentationRequest(userMessage, currentCharts) && shouldForceRunSqlTool(userMessage, messageHistory)
  let forceRunSqlOnRetry = false
  let sqlGuardRetryUsed = false
  let successfulSqlExecutions = 0
  let sqlCheckAttempts = 0
  const continueAtLimit = createToolContinuation(20)

  while (continueLoop) {
    if (await emitStoppedIfAborted()) return

    const canContinue = await continueAtLimit(++iterations, messages, signal)
    if (await emitStoppedIfAborted()) return
    if (!canContinue) {
      onEvent({ type: 'error', error: 'Agent reached its tool-call limit after automatically continuing. Ask it to continue to resume.' })
      return
    }

    let finalMessage
    let bufferedText = ''
    let retriedThisRequest = false
    while (true) {
      let emittedVisibleOutput = false
      try {
        const request = {
          model: model || DEFAULT_MODEL_ID,
          max_tokens: 8096,
          system: [...buildSystemPromptBlocks(schema, latestContextText, normalizedContextMode, groupDatabases, reports, selectedReportId, selectedReport, dbType, currentCharts), ...ruleSession.promptBlocks()],
          tools,
          messages
        }
        if (forceDraftSqlOnFirstTurn && iterations === 1 && !ruleSession.enabled) {
          request.tool_choice = { type: 'tool', name: 'draft_sql_query' }
        } else if (!ruleSession.enabled && ((forceRunSqlOnFirstTurn && iterations === 1) || forceRunSqlOnRetry)) {
          request.tool_choice = { type: 'tool', name: 'run_sql_query' }
        }

        // Sonnet 5.5 and Opus 5.5 reject forced tool_choice values.
        // Keep SQL routing guidance in the prompt while using automatic tool selection.
        if (['claude-opus-5-5', 'claude-sonnet-5-5'].includes(request.model) && request.tool_choice?.type === 'tool') {
          request.system.push({
            type: 'text',
            text: `For this request, call ${request.tool_choice.name} before answering. Follow the tool's safety rules and do not substitute SQL in plain text. This is the data retrieval step, not the entire task: after the result returns, complete any requested chart with its rendering tool. Do not repeat completed work on later conversational turns.`
          })
          delete request.tool_choice
        }

        const stream = client.messages.stream(request, { signal })

        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            if (successfulSqlExecutions > 0 || isRedisDb(dbType)) {
              emittedVisibleOutput = true
              onEvent({ type: 'text_delta', text: event.delta.text })
            } else {
              bufferedText += event.delta.text
            }
          }
        }

        finalMessage = await stream.finalMessage()
        break
      } catch (err) {
        if (signal?.aborted) {
          await onEvent({ type: 'stopped' })
          return
        }
        if (!anthropicStreamRetryUsed && !emittedVisibleOutput && isRetriableAnthropicStreamError(err)) {
          anthropicStreamRetryUsed = true
          retriedThisRequest = true
          bufferedText = ''
          await sleep(ANTHROPIC_STREAM_RETRY_DELAY_MS)
          continue
        }
        if (isRetriableAnthropicStreamError(err)) {
          err.querylogikAnthropicRetryAttempted = retriedThisRequest
        }
        throw err
      }
    }

    if (await emitStoppedIfAborted()) return
    onEvent(usageEventFromFinalMessage(finalMessage))

    if (finalMessage.stop_reason === 'tool_use') {
      forceRunSqlOnRetry = false
      messages.push({ role: 'assistant', content: finalMessage.content })

      const toolResults = []

      for (const block of finalMessage.content) {
        if (block.type !== 'tool_use') continue
        if (await emitStoppedIfAborted()) return

        if (sqlCheck && !['run_sql_query', 'load_database_rules'].includes(block.name)) {
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: 'Only read-only SQL inspection and loading database rules are available during this check.', is_error: true })
          continue
        }

        if (block.name === 'load_database_rules') {
          try {
            const member = ruleSession.load(block.input?.databaseId)
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: `Rules for ${member.name} will be present in the next request. Read them before constructing SQL.` })
            onEvent({ type: 'rules_loaded', databaseId: member.id, databaseName: member.name, characterCount: member.rules.length })
          } catch (error) {
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: error.message, is_error: true })
          }
          continue
        }

        if (['render_advanced_chart', 'get_chart', 'update_chart'].includes(block.name)) {
          try {
            let chart
            if (block.name === 'render_advanced_chart') {
              if (typeof renderAdvancedChart !== 'function') throw new Error('Advanced chart rendering is unavailable.')
              chart = await renderAdvancedChart(block.input || {})
              await onEvent({ type: 'advanced_chart', ...chart })
            } else if (block.name === 'get_chart') {
              if (typeof getChart !== 'function') throw new Error('Chart lookup is unavailable.')
              chart = await getChart(block.input?.chartId)
            } else {
              if (typeof updateChart !== 'function') throw new Error('Chart editing is unavailable.')
              chart = await updateChart(block.input?.chartId, block.input?.expectedRevision, block.input?.patch)
              await onEvent({ type: 'chart_updated', blockId: chart.id, config: chart.config, revision: chart.revision })
            }
            currentCharts = [...currentCharts.filter(existing => existing.id !== chart.id), chartModelMetadata(chart)]
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(chartModelMetadata(chart, block.name === 'get_chart')) })
          } catch (error) {
            if (signal?.aborted) { await emitStoppedIfAborted(); return }
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: `Chart operation failed: ${error.message}`, is_error: true })
          }
          continue
        }

        if (block.name === 'render_chart') {
          onEvent({ type: 'chart', config: block.input })
          if (await emitStoppedIfAborted()) return
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: 'Chart rendered successfully.'
          })
          continue
        }

        if (block.name === 'render_rich_response') {
          try {
            if (typeof renderRichResponse !== 'function') throw new Error('Rich response rendering is unavailable.')
            const richResponse = await renderRichResponse(block.input || {})
            onEvent({ type: 'rich_response', ...richResponse })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Rich response rendered successfully: ${richResponse.title}.`
            })
          } catch (err) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Rich response rendering error: ${err.message}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'create_report') {
          try {
            if (typeof createReport !== 'function') throw new Error('Report creation is unavailable.')
            const saved = await createReport(block.input || {})
            reports = [saved, ...reports.filter(report => report.id !== saved.id)]
            onEvent({ type: 'report_created', report: saved })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Report created: ${saved.title} (reportId=${saved.id}, version=${saved.version}).`
            })
          } catch (err) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Report creation error: ${err.message}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'update_report') {
          try {
            if (typeof updateReport !== 'function') throw new Error('Report updating is unavailable.')
            const saved = await updateReport(block.input?.reportId, block.input || {})
            reports = reports.map(report => report.id === saved.id ? saved : report)
            onEvent({ type: 'report_updated', report: saved })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Report updated: ${saved.title} (reportId=${saved.id}, version=${saved.version}).`
            })
          } catch (err) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Report update error: ${err.message}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'scan_redis_keys') {
          const pattern = typeof block.input?.pattern === 'string' && block.input.pattern.trim() ? block.input.pattern.trim() : '*'
          const count = Number.isFinite(Number(block.input?.count)) ? Number(block.input.count) : undefined
          onEvent({ type: 'tool_start', redisAction: 'scan', redisPattern: pattern })
          try {
            if (typeof scanRedisKeys !== 'function') throw new Error('Redis key scanning is unavailable.')
            if (await emitStoppedIfAborted()) return
            const result = await scanRedisKeys(pattern, count)
            if (await emitStoppedIfAborted()) return
            onEvent({ type: 'tool_result', redisResult: result })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: summarizeRedisResultForModel(result)
            })
          } catch (err) {
            if (signal?.aborted) {
              await onEvent({ type: 'stopped' })
              return
            }
            const errMsg = err.message
            onEvent({ type: 'tool_error', error: errMsg })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Redis key scan error: ${errMsg}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'get_redis_key') {
          const key = typeof block.input?.key === 'string' ? block.input.key.trim() : ''
          if (!key) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: 'Redis key inspection skipped: key was empty.',
              is_error: true
            })
            continue
          }

          onEvent({ type: 'tool_start', redisAction: 'get', redisKey: key })
          try {
            if (typeof getRedisKey !== 'function') throw new Error('Redis key inspection is unavailable.')
            if (await emitStoppedIfAborted()) return
            const result = await getRedisKey(key)
            if (await emitStoppedIfAborted()) return
            onEvent({ type: 'tool_result', redisResult: result })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: summarizeRedisResultForModel(result)
            })
          } catch (err) {
            if (signal?.aborted) {
              await onEvent({ type: 'stopped' })
              return
            }
            const errMsg = err.message
            onEvent({ type: 'tool_error', error: errMsg })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Redis key inspection error: ${errMsg}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'draft_sql_query') {
          if (ruleSession.enabled) {
            try {
              if (!databaseNamesById.has(block.input?.databaseId)) throw new Error('Select a valid databaseId for this SQL draft.')
              ruleSession.assertReady(block.input.databaseId)
            } catch (error) {
              toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: error.message, is_error: true })
              continue
            }
          }
          const sql = typeof block.input?.sql === 'string' ? block.input.sql.trim() : ''
          const summary = typeof block.input?.summary === 'string' ? block.input.summary.trim() : 'Suggested SQL for manual review.'

          if (!sql) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: 'Draft SQL skipped: sql was empty.',
              is_error: true
            })
            continue
          }

          const databaseId = isGroup ? block.input?.databaseId : null
          if (isGroup && !databaseNamesById.has(databaseId)) {
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: 'Select a valid databaseId for this SQL draft.', is_error: true })
            continue
          }
          onEvent({ type: 'sql_draft', sql, summary, databaseId, databaseName: databaseNamesById.get(databaseId) || null })
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: `Draft SQL presented to the user for manual review. Summary: ${summary}`
          })
          continue
        }

        if (block.name === 'update_data_md') {
          const markdown = typeof block.input?.markdown === 'string' ? block.input.markdown : ''
          const summary = typeof block.input?.summary === 'string' ? block.input.summary : 'Updated Data Rules'

          try {
            if (await emitStoppedIfAborted()) return
            const currentContextText = await readLatestContext()
            if (await emitStoppedIfAborted()) return
            const { changelogEntries: existingEntries } = parseDataMd(currentContextText)
            const { changelogEntries: newEntries } = parseDataMd(markdown)
            let safeMarkdown = markdown
            if (existingEntries.length > 0 && newEntries.length === 0) {
              safeMarkdown = serializeDataMd(markdown, existingEntries)
            }
            if (await emitStoppedIfAborted()) return
            await updateContext(safeMarkdown)
            if (await emitStoppedIfAborted()) return
            latestContextText = safeMarkdown
            onEvent({ type: 'context_updated', text: safeMarkdown, summary })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Data Rules updated successfully: ${summary}`
            })
          } catch (err) {
            if (signal?.aborted) {
              await onEvent({ type: 'stopped' })
              return
            }
            const errMsg = err.message
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Data Rules update error: ${errMsg}`,
              is_error: true
            })
          }
          continue
        }

        if (block.name === 'update_changelog') {
          const action = block.input?.action === 'delete' ? 'delete' : 'upsert'
          const topic = typeof block.input?.topic === 'string' ? block.input.topic.trim().toLowerCase() : ''
          const entry = typeof block.input?.entry === 'string' ? block.input.entry.trim() : ''
          const summary = typeof block.input?.summary === 'string' ? block.input.summary : 'Updated changelog'

          if (!topic) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: 'Changelog update skipped: topic was empty.',
              is_error: true
            })
            continue
          }

          if (action === 'upsert' && !entry) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: 'Changelog update skipped: entry was empty.',
              is_error: true
            })
            continue
          }

          try {
            if (await emitStoppedIfAborted()) return
            const currentContextText = await readLatestContext()
            if (await emitStoppedIfAborted()) return
            const { context, changelogEntries } = parseDataMd(currentContextText)
            const entryTopic = getChangelogTopic(entry)
            const matchTopic = entryTopic || topic
            const existingIdx = matchTopic
              ? changelogEntries.findIndex(existing => getChangelogTopic(existing) === matchTopic)
              : -1
            let updatedEntries

            if (action === 'delete') {
              if (existingIdx < 0) {
                toolResults.push({
                  type: 'tool_result',
                  tool_use_id: block.id,
                  content: `Changelog delete skipped: no entry found for topic "${topic}".`
                })
                continue
              }
              updatedEntries = changelogEntries.filter((_, index) => index !== existingIdx)
            } else {
              updatedEntries = existingIdx >= 0
                ? [...changelogEntries.slice(0, existingIdx), entry, ...changelogEntries.slice(existingIdx + 1)]
                : [...changelogEntries, entry]
            }

            const compressedEntries = action === 'delete' ? updatedEntries : compressChangelogIfNeeded(updatedEntries)
            const newContextText = serializeDataMd(context, compressedEntries)

            if (await emitStoppedIfAborted()) return
            await updateContext(newContextText)
            if (await emitStoppedIfAborted()) return
            latestContextText = newContextText
            onEvent({ type: 'context_updated', text: newContextText, summary })
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Changelog ${action === 'delete' ? 'deleted' : 'updated'}: ${summary}`
            })
          } catch (err) {
            if (signal?.aborted) {
              await onEvent({ type: 'stopped' })
              return
            }
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Changelog update error: ${err.message}`,
              is_error: true
            })
          }
          continue
        }

        if (sqlCheck) sqlCheckAttempts += 1
        const sql = block.input?.sql || ''
        const databaseId = isGroup ? String(block.input?.databaseId || '') : null
        const databaseName = databaseId ? databaseNamesById.get(databaseId) : null
        const fetchAllRows = block.input?.fetch_all_rows === true
        onEvent({ type: 'tool_start', sql, databaseId, databaseName })

        try {
          if (await emitStoppedIfAborted()) return
          if (isGroup && !databaseNamesById.has(databaseId)) {
            throw new Error(`Unknown or missing databaseId: ${databaseId || '(empty)'}`)
          }
          if (sqlCheck && isGroup && databaseId !== sqlCheck.databaseId) throw new Error('Check only the original draft target database.')
          if (sqlCheck && sqlDraftCheckMode(sql) !== 'test') throw new Error('SQL checks allow only read-only SELECT/WITH inspection queries. Never execute the proposed change.')
          if (isGroup) ruleSession.assertReady(databaseId)
          const result = isGroup ? await runQuery(databaseId, sql) : await runQuery(sql)
          if (await emitStoppedIfAborted()) return
          successfulSqlExecutions += 1
          const modelContext = buildQueryResultModelContext(
            { sql, columns: result.columns, rows: result.rows, rowCount: result.rowCount },
            {
              fetchAllRows,
              sampleRows: CONTEXT_MODE_CONFIG[normalizedContextMode].currentToolSampleRows
            }
          )
          await onEvent({
            type: 'tool_result',
            resultId: block.id,
            columns: result.columns,
            rows: result.rows,
            rowCount: result.rowCount,
            databaseId,
            databaseName,
            ...modelContext.metadata
          })
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: `Query result ID: ${block.id}\n${databaseName ? `Database: ${databaseName} (${databaseId})\n` : ''}${modelContext.text}`
          })
        } catch (err) {
          if (signal?.aborted) {
            await onEvent({ type: 'stopped' })
            return
          }
          const errMsg = err.message
          onEvent({ type: 'tool_error', error: errMsg, databaseId, databaseName })
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: `${databaseName ? `Database: ${databaseName} (${databaseId})\n` : ''}Query error: ${errMsg}`,
            is_error: true
          })
        }
      }

      if (await emitStoppedIfAborted()) return
      messages.push({ role: 'user', content: toolResults })
    } else {
      const completedText = finalMessageText(finalMessage) || bufferedText
      if (sqlCheck && sqlCheckAttempts === 0) {
        if (!sqlGuardRetryUsed) {
          sqlGuardRetryUsed = true
          forceRunSqlOnRetry = true
          messages.push({ role: 'assistant', content: finalMessage.content })
          messages.push({ role: 'user', content: 'This check needs fresh read-only SQL evidence. Load required database rules, then call run_sql_query. Never execute the proposed modification.' })
          continue
        }
        onEvent({ type: 'error', error: 'Unable to verify: no fresh database check was performed. Please try again.' })
        return
      }
      const shouldValidateDatabaseClaims = !isRedisDb(dbType)
        && !forceDraftSqlOnFirstTurn
        && !isExplicitReportRequest(userMessage)
        && !(isNonDataSqlRequest(userMessage) && !requestsFreshDatabaseEvidence(userMessage))
        && !isSqlExplanationFollowUp(userMessage, messageHistory)
        && !isExistingResultFollowUp(userMessage, messageHistory)
      if (shouldValidateDatabaseClaims && successfulSqlExecutions === 0 && containsUnverifiedDatabaseClaim(completedText)) {
        if (!sqlGuardRetryUsed) {
          sqlGuardRetryUsed = true
          forceRunSqlOnRetry = true
          messages.push({ role: 'assistant', content: finalMessage.content })
          messages.push({ role: 'user', content: 'Your answer appeared to claim database facts without supporting query results. Use run_sql_query for fresh facts. If you are only explaining SQL or a hypothetical example, make that distinction explicit and do not invent actual database results.' })
          continue
        }
        onEvent({
          type: 'error',
          error: 'The response could not be verified against the database. Please try again.'
        })
        return
      }
      if (bufferedText) {
        onEvent({ type: 'text_delta', text: bufferedText })
      }
      continueLoop = false
      onEvent({ type: 'done' })
    }
  }
}
