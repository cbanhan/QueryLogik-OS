import { typeFamily } from '../../shared/csvTypes.mjs'
export { typeFamily } from '../../shared/csvTypes.mjs'
export const CSV_MAX_BYTES = 10 * 1024 * 1024
export const CSV_MAX_ROWS = 10000
export const CSV_MAX_COLUMNS = 200

export function parseCsv(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > CSV_MAX_BYTES) throw new Error('CSV must be no larger than 10 MB.')
  text = text.replace(/^\uFEFF/, '')
  if (text.includes('\0')) throw new Error('CSV contains unsupported null characters. Use UTF-8 encoding.')
  const records = []
  let row = [], field = '', quoted = false, closed = false, started = false
  const cell = () => { row.push(field); field = ''; closed = false; started = false; if (row.length > CSV_MAX_COLUMNS) throw new Error('CSV supports at most 200 columns.') }
  const record = () => { const nonempty = started || closed || row.length > 0; cell(); if (nonempty) records.push(row); row = []; if (records.length > CSV_MAX_ROWS + 1) throw new Error('CSV supports at most 10,000 data rows.') }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else { quoted = false; closed = true } }
      else field += c
    } else if (c === ',') cell()
    else if (c === '\n' || c === '\r') { record(); if (c === '\r' && text[i + 1] === '\n') i++ }
    else if (closed) throw new Error('Unexpected text after a quoted CSV field.')
    else if (c === '"') { if (started) throw new Error('Unexpected quote in CSV field.'); quoted = true; started = true }
    else { field += c; started = true }
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.')
  if (field || row.length || closed) record()
  if (records.length < 2) throw new Error('CSV needs a header and at least one data row.')
  const headers = records.shift().map(value => value.trim())
  if (headers.some(value => !value) || new Set(headers.map(value => value.toLowerCase())).size !== headers.length) throw new Error('CSV headers must be nonempty and unique (ignoring case).')
  if (headers.length * records.length > 500000) throw new Error('CSV supports at most 500,000 cells.')
  records.forEach((values, index) => { if (values.length !== headers.length) throw new Error(`CSV data row ${index + 1} has ${values.length} fields; expected ${headers.length}.`) })
  return { headers, rows: records }
}

export function convertValue(value, column, dbType) {
  if (value === null) {
    if (!column.nullable) throw new Error('requires a value (NOT NULL)')
    return null
  }
  if (typeof value !== 'string') throw new Error('requires a text value')
  const type = typeFamily(column.dataType), trimmed = value.trim()
  if (type === 'boolean') {
    if (!/^(true|false|1|0)$/i.test(trimmed)) throw new Error('requires true or false')
    const result = /^(true|1)$/i.test(trimmed)
    return dbType === 'sqlite' || dbType === 'mysql' ? Number(result) : result
  }
  if (type === 'integer') {
    if (!/^[+-]?\d+$/.test(trimmed)) throw new Error('requires an integer')
    // Keep bigint identifiers exact; never round them through Number.
    if (dbType === 'sqlite') { const n = BigInt(trimmed); if (n < -(2n ** 63n) || n > 2n ** 63n - 1n) throw new Error('is outside the 64-bit integer range'); return n }
    return trimmed
  }
  if (type === 'number') {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed) || !Number.isFinite(Number(trimmed))) throw new Error('requires a finite number')
    return dbType === 'sqlite' ? Number(trimmed) : trimmed
  }
  if (type === 'date' || type === 'timestamp') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed.slice(0, 10))) throw new Error('requires an ISO date (YYYY-MM-DD) or timestamp')
    const date = new Date(`${trimmed.slice(0, 10)}T00:00:00Z`)
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed.slice(0, 10)) throw new Error('contains an invalid date')
    if (type === 'date' && trimmed.length !== 10) throw new Error('requires YYYY-MM-DD')
    if (type === 'timestamp' && (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(trimmed) || !Number.isFinite(Date.parse(trimmed)))) throw new Error('requires an ISO timestamp, including hours, minutes, and seconds')
  }
  if (type === 'json') { try { JSON.parse(value) } catch { throw new Error('requires valid JSON') } }
  if (column.maxLength && [...value].length > column.maxLength) throw new Error(`exceeds ${column.maxLength} characters`)
  return value
}

export function prepareImport(csv, columns, mappings, dbType, uploadTime = new Date().toISOString()) {
  if (!Array.isArray(mappings) || mappings.length !== columns.length) throw new Error('Map every destination column.')
  const names = new Set()
  const mapped = columns.map(column => {
    const mapping = mappings.find(item => item?.column === column.name)
    if (!mapping || names.has(mapping.column)) throw new Error('Column mapping does not match this table.')
    names.add(mapping.column)
    if (!['csv', 'fixed', 'now', 'default', 'null'].includes(mapping.source)) throw new Error(`Choose a source for ${column.name}.`)
    if (column.generated && mapping.source !== 'default') throw new Error(`${column.name} is generated by the database.`)
    if (mapping.source === 'default' && !column.hasDefault && !column.nullable && !column.generated) throw new Error(`${column.name} is required and has no default.`)
    if (mapping.source === 'csv' && (!Number.isInteger(mapping.index) || mapping.index < 0 || mapping.index >= csv.headers.length)) throw new Error(`Choose a CSV field for ${column.name}.`)
    if (mapping.source === 'now' && typeFamily(column.dataType) !== 'timestamp') throw new Error(`Upload time requires a timestamp column: ${column.name}.`)
    return { column, mapping }
  })
  const included = mapped.filter(item => item.mapping.source !== 'default')
  const rows = csv.rows.map((row, index) => included.map(({ column, mapping }) => {
    let value = mapping.source === 'csv' ? row[mapping.index] : mapping.source === 'fixed' ? mapping.value : mapping.source === 'null' ? null : uploadTime
    if (mapping.source === 'csv' && mapping.emptyAsNull === true && value === '') value = null
    if (mapping.source === 'now' && dbType === 'mysql') value = uploadTime.replace('T', ' ').replace('Z', '')
    try { return convertValue(value, column, dbType) } catch (error) { throw new Error(`CSV data row ${index + 1}, column “${column.name}”: ${error.message}.`) }
  }))
  return { columns: included.map(item => item.column.name), rows, uploadTime }
}

export function quoteIdentifier(value, dbType) {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('Invalid database identifier.')
  const q = dbType === 'mysql' ? '`' : '"'
  return q + value.split(q).join(q + q) + q
}

export function buildInsert(table, columns, rows, dbType) {
  const target = `${quoteIdentifier(table.schema, dbType)}.${quoteIdentifier(table.name, dbType)}`
  if (!columns.length) return { sql: dbType === 'mysql' ? `INSERT INTO ${target} () VALUES ()` : `INSERT INTO ${target} DEFAULT VALUES`, values: [] }
  let parameter = 0
  const values = rows.flat()
  const tuples = rows.map(row => '(' + row.map(() => dbType === 'postgres' || dbType === 'redshift' ? `$${++parameter}` : '?').join(', ') + ')')
  return { sql: `INSERT INTO ${target} (${columns.map(name => quoteIdentifier(name, dbType)).join(', ')}) VALUES ${tuples.join(', ')}`, values }
}

// Defaults are intentionally not evaluated: preview must never write or advance sequences.
export function buildRowPreview(plan, columns) {
  const positions = new Map(plan.columns.map((name, index) => [name, index]))
  return {
    columns: columns.map(column => column.name),
    rows: plan.rows.slice(0, 5).map(row => columns.map(column => {
      if (positions.has(column.name)) {
        const value = row[positions.get(column.name)]
        return typeof value === 'bigint' ? value.toString() : value
      }
      if (column.generated) return { previewLabel: 'Generated by database' }
      if (column.hasDefault) return { previewLabel: `Database default: ${column.default ?? 'assigned on import'}` }
      return null
    }))
  }
}
