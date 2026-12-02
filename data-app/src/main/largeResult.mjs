export const LARGE_RESULT_THRESHOLD_ROWS = 500
export const LARGE_RESULT_MODEL_ROW_CAP = 100
export const LARGE_RESULT_PROFILE_ROW_CAP = 10000
export const LARGE_RESULT_PROFILE_CELL_CAP = 250000

const PROFILE_TEXT_CAP = 12000
const REPRESENTATIVE_ROWS_TEXT_CAP = 24000
const CELL_PREVIEW_CHAR_CAP = 300
const COLUMN_NAME_CHAR_CAP = 120
const ENUM_DISTINCT_CAP = 20
const TRACKED_DISTINCT_CAP = 64
const TOP_VALUE_CAP = 5
const JSON_KEY_CAP = 12

function finiteNonNegativeInteger(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback
}

function truncate(value, maxChars) {
  const text = String(value ?? '')
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(maxChars - 1, 0))}…`
}

function safeJsonStringify(value) {
  const seen = new WeakSet()
  try {
    return JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return item.toString()
      if (typeof item === 'number' && !Number.isFinite(item)) return String(item)
      if (item && typeof item === 'object') {
        if (seen.has(item)) return '[Circular]'
        seen.add(item)
      }
      return item
    })
  } catch {
    return String(value)
  }
}

function previewValue(value, maxChars = CELL_PREVIEW_CHAR_CAP) {
  if (value == null) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer?.(value)) return `[binary ${value.length} bytes]`
  if (ArrayBuffer.isView(value)) return `[binary ${value.byteLength} bytes]`
  if (typeof value === 'object') return truncate(safeJsonStringify(value), maxChars)
  return truncate(value, maxChars)
}

function sensitiveColumnName(name) {
  return /(^|_)(password|passwd|secret|access_token|refresh_token|api_key|license_key|credential|authorization|auth_header|connection_string)($|_)/i.test(String(name || ''))
}

function rowAsPreviewObject(columns, row, maxChars = REPRESENTATIVE_ROWS_TEXT_CAP) {
  const object = {}
  let omittedColumns = 0

  for (let index = 0; index < columns.length; index += 1) {
    const column = truncate(columns[index], COLUMN_NAME_CHAR_CAP)
    object[column] = sensitiveColumnName(column) ? '[redacted]' : previewValue(row?.[index])
    if (safeJsonStringify(object).length > maxChars) {
      delete object[column]
      omittedColumns = columns.length - index
      break
    }
  }

  if (omittedColumns > 0) object.__modelContextNote = `${omittedColumns} columns omitted by row text budget`
  return object
}

export function selectRepresentativeRows(rows = [], maxRows = LARGE_RESULT_MODEL_ROW_CAP) {
  if (!Array.isArray(rows) || maxRows <= 0) return []
  if (rows.length <= maxRows) return rows.slice()

  const cap = Math.min(Math.floor(maxRows), rows.length)
  const edgeCount = Math.min(10, Math.floor(cap / 4))
  const indexes = new Set()
  for (let index = 0; index < edgeCount; index += 1) indexes.add(index)
  for (let index = rows.length - edgeCount; index < rows.length; index += 1) indexes.add(index)

  const remaining = cap - indexes.size
  for (let slot = 0; slot < remaining; slot += 1) {
    const ratio = remaining === 1 ? 0.5 : slot / (remaining - 1)
    const index = Math.round(edgeCount + ratio * (rows.length - (edgeCount * 2) - 1))
    indexes.add(index)
  }

  if (indexes.size < cap) {
    const step = (rows.length - 1) / Math.max(cap - 1, 1)
    for (let slot = 0; slot < cap && indexes.size < cap; slot += 1) {
      indexes.add(Math.round(slot * step))
    }
  }

  return [...indexes].sort((a, b) => a - b).slice(0, cap).map(index => rows[index])
}

function serializeRows(columns, rows, maxChars = REPRESENTATIVE_ROWS_TEXT_CAP) {
  const serializedRows = []
  let usedChars = 2

  for (const row of rows) {
    const remainingChars = Math.max(maxChars - usedChars - (serializedRows.length > 0 ? 1 : 0), 2)
    const serialized = safeJsonStringify(rowAsPreviewObject(columns, row, remainingChars))
    const nextSize = serialized.length + (serializedRows.length > 0 ? 1 : 0)
    if (usedChars + nextSize > maxChars) break
    serializedRows.push(serialized)
    usedChars += nextSize
    if (usedChars >= maxChars) break
  }

  return {
    text: `[${serializedRows.join(',')}]`,
    rowsIncluded: serializedRows.length,
    truncatedByTextBudget: serializedRows.length < rows.length
  }
}

function isBlank(value) {
  return typeof value === 'string' && value.trim() === ''
}

function identifierName(name) {
  return /(^id$|_id$|^uuid$|_uuid$|^guid$|_guid$)/i.test(String(name || ''))
}

function uuidLike(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.trim())
}

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  return null
}

function dateValue(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(normalized)) return null
  const parsed = Date.parse(normalized)
  return Number.isNaN(parsed) ? null : parsed
}

function jsonValue(value) {
  if (value && typeof value === 'object' && !(value instanceof Date) && !ArrayBuffer.isView(value)) return value
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  if (!(normalized.startsWith('{') || normalized.startsWith('['))) return null
  try {
    return JSON.parse(normalized)
  } catch {
    return null
  }
}

function valueKey(value) {
  return truncate(typeof value === 'string' ? value : safeJsonStringify(value), 100)
}

function percentile(sorted, ratio) {
  if (sorted.length === 0) return null
  const index = (sorted.length - 1) * ratio
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + ((sorted[upper] - sorted[lower]) * (index - lower))
}

function compactNumber(value) {
  if (!Number.isFinite(value)) return 'n/a'
  return Number(value.toPrecision(6)).toString()
}

function percentage(count, total) {
  return total > 0 ? `${compactNumber((count / total) * 100)}%` : '0%'
}

function profileColumn(name, values, totalScanned) {
  let nullCount = 0
  let blankCount = 0
  let uuidCount = 0
  let booleanCount = 0
  let numericCount = 0
  let dateCount = 0
  let jsonCount = 0
  let trueCount = 0
  let falseCount = 0
  let textLengthTotal = 0
  let textLengthMax = 0
  let textCount = 0
  let stringCount = 0
  let tokenLikeCount = 0
  const numericValues = []
  const dateValues = []
  const jsonKeys = new Set()
  const distinct = new Map()
  let distinctOverflow = false

  for (const value of values) {
    if (value == null) {
      nullCount += 1
      continue
    }
    if (isBlank(value)) {
      blankCount += 1
      continue
    }

    const key = valueKey(value)
    if (distinct.has(key)) distinct.set(key, distinct.get(key) + 1)
    else if (distinct.size < TRACKED_DISTINCT_CAP) distinct.set(key, 1)
    else distinctOverflow = true

    if (uuidLike(value)) uuidCount += 1
    const boolean = booleanValue(value)
    if (boolean !== null) {
      booleanCount += 1
      if (boolean) trueCount += 1
      else falseCount += 1
    }
    const numeric = numericValue(value)
    if (numeric !== null) {
      numericCount += 1
      numericValues.push(numeric)
    }
    const date = dateValue(value)
    if (date !== null) {
      dateCount += 1
      dateValues.push(date)
    }
    const json = jsonValue(value)
    if (json !== null) {
      jsonCount += 1
      if (json && !Array.isArray(json) && typeof json === 'object') {
        for (const jsonKey of Object.keys(json)) {
          if (jsonKeys.size >= JSON_KEY_CAP) break
          jsonKeys.add(truncate(jsonKey, 80))
        }
      }
    }
    if (typeof value === 'string') {
      stringCount += 1
      if (/^[A-Za-z0-9_-]{8,}$/.test(value.trim())) tokenLikeCount += 1
      textCount += 1
      textLengthTotal += value.length
      textLengthMax = Math.max(textLengthMax, value.length)
    }
  }

  const populated = totalScanned - nullCount - blankCount
  const knownDistinct = distinct.size
  const distinctRatio = populated > 0 ? knownDistinct / populated : 0
  const strongIdentifier = identifierName(name) || (populated >= 5 && uuidCount / populated >= 0.8)
  const highDistinctIdentifier = populated >= 20
    && stringCount / populated >= 0.95
    && tokenLikeCount / populated >= 0.8
    && (distinctOverflow || distinctRatio >= 0.98)
  const looksIdentifier = strongIdentifier || highDistinctIdentifier
  const details = [
    `null=${nullCount} (${percentage(nullCount, totalScanned)})`,
    `blank=${blankCount} (${percentage(blankCount, totalScanned)})`
  ]

  if (sensitiveColumnName(name)) {
    details.push('type=sensitive (values redacted from model context)')
    return `- ${truncate(name, COLUMN_NAME_CHAR_CAP)}: ${details.join('; ')}`
  }

  if (populated === 0) {
    details.push('type=empty')
  } else if (strongIdentifier) {
    const reason = identifierName(name) ? 'name' : uuidCount / populated >= 0.8 ? 'UUID shape' : 'high distinct ratio'
    details.push(`type=identifier-like (${reason})`)
  } else if (booleanCount / populated >= 0.95) {
    details.push(`type=boolean, true=${trueCount}, false=${falseCount}`)
  } else if (numericCount / populated >= 0.95) {
    numericValues.sort((a, b) => a - b)
    const average = numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length
    details.push(`type=numeric, min=${compactNumber(numericValues[0])}, p25≈${compactNumber(percentile(numericValues, 0.25))}, median≈${compactNumber(percentile(numericValues, 0.5))}, p75≈${compactNumber(percentile(numericValues, 0.75))}, max=${compactNumber(numericValues.at(-1))}, average≈${compactNumber(average)}`)
  } else if (dateCount / populated >= 0.9) {
    dateValues.sort((a, b) => a - b)
    const hasTime = values.some(value => value instanceof Date || (typeof value === 'string' && /[T\s]\d{2}:\d{2}/.test(value)))
    details.push(`type=date/time (${hasTime ? 'timestamp' : 'date'}), parse_success=${percentage(dateCount, populated)}, min=${new Date(dateValues[0]).toISOString()}, max=${new Date(dateValues.at(-1)).toISOString()}`)
  } else if (jsonCount / populated >= 0.8) {
    details.push(`type=JSON-like, parse_success=${percentage(jsonCount, populated)}${jsonKeys.size ? `, top_level_keys=${safeJsonStringify([...jsonKeys])}` : ''}`)
  } else if (highDistinctIdentifier) {
    details.push('type=identifier-like (high distinct ratio)')
  } else {
    details.push(`type=text${textCount ? `, length_average≈${compactNumber(textLengthTotal / textCount)}, length_max=${textLengthMax}` : ''}`)
  }

  if (!looksIdentifier && !distinctOverflow && knownDistinct > 0 && knownDistinct <= ENUM_DISTINCT_CAP && knownDistinct / populated <= 0.2) {
    const topValues = [...distinct.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, TOP_VALUE_CAP)
      .map(([value, count]) => `${safeJsonStringify(truncate(value, 80))}:${count}`)
    details.push(`enum-like distinct=${knownDistinct}, top={${topValues.join(', ')}}`)
  } else if (distinctOverflow) {
    details.push(`distinct> ${TRACKED_DISTINCT_CAP}`)
  } else {
    details.push(`distinct=${knownDistinct}`)
  }

  return `- ${truncate(name, COLUMN_NAME_CHAR_CAP)}: ${details.join('; ')}`
}

export function buildColumnProfile(columns = [], rows = []) {
  const safeColumns = Array.isArray(columns) ? columns : []
  const safeRows = Array.isArray(rows) ? rows : []
  const rowCapFromCells = safeColumns.length > 0
    ? Math.max(1, Math.floor(LARGE_RESULT_PROFILE_CELL_CAP / safeColumns.length))
    : LARGE_RESULT_PROFILE_ROW_CAP
  const scanCap = Math.min(LARGE_RESULT_PROFILE_ROW_CAP, rowCapFromCells, safeRows.length)
  const scannedRows = selectRepresentativeRows(safeRows, scanCap)
  const lines = []
  let usedChars = 0

  for (let columnIndex = 0; columnIndex < safeColumns.length; columnIndex += 1) {
    const values = scannedRows.map(row => row?.[columnIndex])
    const line = profileColumn(safeColumns[columnIndex], values, scannedRows.length)
    if (lines.length > 0 && usedChars + line.length + 1 > PROFILE_TEXT_CAP) break
    lines.push(line)
    usedChars += line.length + 1
  }

  return {
    text: lines.length ? lines.join('\n') : '(no columns)',
    rowsScanned: scannedRows.length,
    columnsProfiled: lines.length,
    columnsOmitted: Math.max(safeColumns.length - lines.length, 0),
    isSampled: scannedRows.length < safeRows.length
  }
}

export function buildQueryResultModelContext({ sql, columns = [], rows = [], rowCount = 0 }, options = {}) {
  const safeColumns = Array.isArray(columns) ? columns : []
  const safeRows = Array.isArray(rows) ? rows : []
  const declaredRowCount = finiteNonNegativeInteger(rowCount, safeRows.length)
  const effectiveRowCount = Math.max(declaredRowCount, safeRows.length)
  const isLargeResult = effectiveRowCount > LARGE_RESULT_THRESHOLD_ROWS

  if (isLargeResult) {
    const representativeRows = selectRepresentativeRows(safeRows, LARGE_RESULT_MODEL_ROW_CAP)
    const serialized = serializeRows(safeColumns, representativeRows)
    const profile = buildColumnProfile(safeColumns, safeRows)
    const countMismatch = declaredRowCount !== safeRows.length
      ? ` Count note: rowCount=${declaredRowCount}, while ${safeRows.length} rows are locally available.`
      : ''
    const profileScope = profile.isSampled
      ? `Profile statistics are approximate and based on a deterministic scan of ${profile.rowsScanned} of ${safeRows.length} locally available rows.`
      : `Profile statistics were computed from all ${profile.rowsScanned} locally available rows.`

    return {
      text: [
        `SQL: ${sql}`,
        `Large result mode: query returned ${declaredRowCount} row${declaredRowCount === 1 ? '' : 's'} to the app. Only ${serialized.rowsIncluded} representative row${serialized.rowsIncluded === 1 ? '' : 's'} (maximum ${LARGE_RESULT_MODEL_ROW_CAP}) plus a bounded local column profile are included in model context.${countMismatch}`,
        `Columns: ${safeColumns.length ? safeColumns.join(', ') : '(none)'}`,
        profileScope,
        `Column profile (${profile.columnsProfiled} profiled${profile.columnsOmitted ? `, ${profile.columnsOmitted} omitted by the profile text budget` : ''}):\n${profile.text}`,
        `Representative rows (${serialized.rowsIncluded} of ${safeRows.length} locally available): ${serialized.text}`,
        serialized.truncatedByTextBudget ? 'Additional selected rows were omitted because the representative-row text budget was reached.' : null,
        'Do not make row-level claims about unseen rows. Run targeted SQL aggregates or filters for exact totals, grouped breakdowns, rare values, or row-specific assertions.'
      ].filter(Boolean).join('\n'),
      metadata: {
        modelContextMode: 'large_result',
        modelRowsIncluded: serialized.rowsIncluded,
        profileRowsScanned: profile.rowsScanned
      }
    }
  }

  const requestedLimit = options.fetchAllRows ? null : options.sampleRows
  const selectedRows = requestedLimit == null ? safeRows : safeRows.slice(0, Math.max(0, requestedLimit))
  const serialized = serializeRows(safeColumns, selectedRows)
  const hiddenRows = Math.max(safeRows.length - serialized.rowsIncluded, 0)

  return {
    text: [
      `SQL: ${sql}`,
      `Result: ${declaredRowCount} row${declaredRowCount === 1 ? '' : 's'}`,
      `Columns: ${safeColumns.length ? safeColumns.join(', ') : '(none)'}`,
      `Sample rows (${serialized.rowsIncluded} of ${safeRows.length} returned to the app): ${serialized.text}`,
      hiddenRows > 0 ? `${hiddenRows} additional row${hiddenRows === 1 ? '' : 's'} were rendered in the UI but omitted from model context.` : 'No additional rows were omitted from model context.',
      'Use targeted SQL aggregates or filters if more detail is needed.'
    ].join('\n'),
    metadata: null
  }
}
