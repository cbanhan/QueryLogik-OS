import { buildInsert, prepareImport, quoteIdentifier } from './core.mjs'

export async function query(client, type, sql, values = []) {
  if (type === 'sqlite') {
    const statement = client.prepare(sql)
    return statement.reader ? { rows: statement.all(...values) } : { rowCount: statement.run(...values).changes }
  }
  if (type === 'mysql') {
    const [result] = await client.query(sql, values)
    return Array.isArray(result) ? { rows: result } : { rowCount: result.affectedRows, warnings: result.warningStatus }
  }
  return client.query(sql, values)
}

export async function inspectTable(client, type, table) {
  const q = (sql, values) => query(client, type, sql, values)
  if (type === 'sqlite') {
    if (table.schema !== 'main') throw new Error('Only the main SQLite database is supported.')
    const object = (await q("SELECT type, sql FROM sqlite_master WHERE name = ?", [table.name])).rows[0]
    if (object?.type !== 'table' || /^CREATE\s+VIRTUAL/i.test(object.sql)) throw new Error('Choose an ordinary writable table.')
    const columns = (await q(`PRAGMA table_xinfo(${quoteIdentifier(table.name, type)})`)).rows
    const pkIndex = (await q(`PRAGMA index_list(${quoteIdentifier(table.name, type)})`)).rows.some(index => index.origin === 'pk')
    return columns.map(c => {
      const auto = c.pk === 1 && c.type.toUpperCase() === 'INTEGER' && !pkIndex && !/WITHOUT\s+ROWID/i.test(object.sql)
      return { name: c.name, dataType: c.type || 'TEXT', nullable: !c.notnull && !c.pk, hasDefault: c.dflt_value !== null || auto, generated: c.hidden !== 0 || auto, default: c.dflt_value }
    })
  }
  const params = [table.schema, table.name]
  const placeholders = type === 'mysql' ? ['?', '?'] : ['$1', '$2']
  const where = `table_schema = ${placeholders[0]} AND table_name = ${placeholders[1]}`
  const info = (await q(`SELECT table_type${type === 'mysql' ? ', engine' : ''} FROM information_schema.tables WHERE ${where}`, params)).rows[0]
  if (info?.table_type !== 'BASE TABLE') throw new Error('Choose an ordinary table with accessible metadata.')
  if (type === 'mysql') {
    if (String(info.engine).toLowerCase() !== 'innodb') throw new Error('CSV import requires an InnoDB table so failures can roll back.')
    const triggers = (await q('SELECT trigger_name FROM information_schema.triggers WHERE event_object_schema = ? AND event_object_table = ?', params)).rows
    if (triggers.length) throw new Error('CSV import into MySQL tables with triggers is not supported yet; trigger writes may not be transactional.')
  }
  const extra = type === 'mysql' ? ', extra' : type === 'postgres' ? ', is_identity, is_generated' : ''
  const columns = (await q(`SELECT column_name, data_type${type === 'mysql' ? ', column_type' : ''}, is_nullable, column_default, character_maximum_length${extra} FROM information_schema.columns WHERE ${where} ORDER BY ordinal_position`, params)).rows
  if (!columns.length) throw new Error('No accessible columns found for this table.')
  return columns.map(c => {
    const generated = type === 'mysql' ? /auto_increment|(?:VIRTUAL|STORED) GENERATED/i.test(c.extra || '') : type === 'postgres' ? c.is_identity === 'YES' || c.is_generated === 'ALWAYS' : /identity\s*\(/i.test(c.column_default || '')
    return { name: c.column_name, dataType: c.column_type || c.data_type, nullable: c.is_nullable === 'YES', hasDefault: c.column_default !== null || generated, generated, default: c.column_default, maxLength: c.character_maximum_length == null ? null : Number(c.character_maximum_length) }
  })
}

export async function executeImport({ client, type, table, csv, columns, mappings, checkCanceled, onProgress = () => {}, yieldControl = () => new Promise(resolve => setImmediate(resolve)) }) {
  const q = (sql, values) => query(client, type, sql, values)
  let began = false, committing = false, first = 0, last = 0
  try {
    checkCanceled()
    if (type === 'sqlite') { await q('PRAGMA foreign_keys = ON'); await q('PRAGMA busy_timeout = 1000') }
    if (type === 'mysql') {
      await q("SET SESSION sql_mode = CONCAT_WS(',', @@sql_mode, 'STRICT_ALL_TABLES', 'NO_ZERO_DATE', 'NO_ZERO_IN_DATE')")
      await q("SET SESSION time_zone = '+00:00'")
      await q('SET SESSION foreign_key_checks = 1')
      await q('SET SESSION unique_checks = 1')
    }
    await q(type === 'sqlite' ? 'BEGIN IMMEDIATE' : 'BEGIN')
    began = true
    const target = `${quoteIdentifier(table.schema, type)}.${quoteIdentifier(table.name, type)}`
    if (type === 'postgres') await q(`LOCK TABLE ${target} IN ROW EXCLUSIVE MODE`)
    if (type === 'redshift') await q(`LOCK TABLE ${target}`)
    if (type === 'mysql') await q(`SELECT * FROM ${target} LIMIT 0`)
    const fresh = await inspectTable(client, type, table)
    const signature = list => JSON.stringify(list.map(column => Object.fromEntries(Object.entries(column).sort(([a], [b]) => a.localeCompare(b)))))
    if (signature(fresh) !== signature(columns)) throw new Error('The table definition changed. Close the wizard and preview the import again.')
    const plan = prepareImport(csv, fresh, mappings, type)
    // 900 parameters also fits conservative SQLite parameter limits.
    const batchSize = plan.columns.length ? Math.max(1, Math.min(100, Math.floor(900 / plan.columns.length))) : 1
    for (let offset = 0; offset < plan.rows.length; offset += batchSize) {
      checkCanceled()
      const batch = plan.rows.slice(offset, offset + batchSize)
      first = offset + 1; last = offset + batch.length
      const statement = buildInsert(table, plan.columns, batch, type)
      const result = await q(statement.sql, statement.values)
      if (result.warnings) throw new Error('The database reported an import warning; values may have been truncated or converted.')
      if (Number(result.rowCount) !== batch.length) throw new Error('The database did not insert every requested row.')
      onProgress(last, plan.rows.length)
      await yieldControl()
    }
    checkCanceled()
    committing = true
    onProgress(plan.rows.length, plan.rows.length, 'committing')
    await q('COMMIT')
    began = false
    return { ok: true, rowCount: plan.rows.length, uploadTime: plan.uploadTime }
  } catch (error) {
    let rolledBack = false
    if (began) { try { await q('ROLLBACK'); rolledBack = true } catch {} }
    const uncertain = committing || (began && !rolledBack)
    // Do not expose provider messages that can contain complete imported rows.
    const constraint = error.constraint ? ` Constraint: ${String(error.constraint).slice(0, 150)}.` : ''
    const column = error.column ? ` Column: ${String(error.column).slice(0, 150)}.` : ''
    const code = error.code ? ` (${String(error.code).replace(/[^a-z0-9_]/gi, '').slice(0, 60)})` : ''
    const detail = error.code ? `Database rejected the import${code}.${column}${constraint}` : error.message
    return { ok: false, uncertain, error: `${detail}${first ? ` CSV data rows ${first}–${last}.` : ''} ${uncertain ? 'The final outcome could not be confirmed. Check the table before importing again.' : began ? 'The import was rolled back; no rows from this import were saved.' : 'No rows were imported.'}` }
  }
}
