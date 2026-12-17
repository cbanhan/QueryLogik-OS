import { mysqlTlsOptions } from '../shared/connectionSecurity.mjs'
import { connectToD1 } from './d1.mjs'
import pg from 'pg'
import mysql from 'mysql2/promise'
import Database from 'better-sqlite3'
import { connectToRedis, disconnectFromRedis, getRedisKeyspace } from './redis.js'
const { Client } = pg

const READ_ONLY_VERBS = new Set(['SELECT', 'WITH'])
const MYSQL_SYSTEM_SCHEMAS = ['information_schema', 'performance_schema', 'mysql', 'sys']

export async function connectToDb(credentials) {
  const dbType = String(credentials.dbType || 'postgres').toLowerCase()
  if (dbType === 'd1') return connectToD1(credentials)
  if (dbType === 'sqlite') return connectToSqlite(credentials)
  if (dbType === 'mysql') return connectToMysql(credentials)
  if (dbType === 'redis') return connectToRedis(credentials)

  const ssl = credentials.ssl ? { rejectUnauthorized: credentials.sslVerify === true } : false
  // pg overlays URL options on the supplied config. A Redshift URL must
  // never silently switch off the encryption required by the string form.
  if (dbType === 'redshift' && credentials.connectionString) {
    const { searchParams } = new URL(credentials.connectionString)
    if (searchParams.getAll('sslmode').includes('disable') ||
        searchParams.getAll('ssl').some(value => ['0', 'false'].includes(value))) {
      throw new Error('Redshift connection strings require SSL. Remove the option that disables SSL.')
    }
  }
  const config = credentials.connectionString
    ? {
        connectionString: credentials.connectionString,
        ssl,
        connectionTimeoutMillis: 10000
      }
    : {
        host: credentials.host,
        port: parseInt(credentials.port, 10) || 5432,
        database: credentials.database,
        user: credentials.user,
        password: credentials.password,
        ssl,
        connectionTimeoutMillis: 10000
      }
  const client = new Client(config)
  await client.connect()
  client._connectConfig = config
  client._backendPid = client.processID
  client._dbType = dbType
  return client
}

async function connectToSqlite(credentials) {
  const filePath = String(credentials.filePath || '').trim()
  if (!filePath) throw new Error('SQLite file path is required.')
  const client = new Database(filePath)
  client._dbType = 'sqlite'
  client._filePath = filePath
  return client
}

async function connectToMysql(credentials) {
  const ssl = mysqlTlsOptions(credentials)
  const config = {
    host: credentials.host,
    port: parseInt(credentials.port, 10) || 3306,
    database: credentials.database,
    user: credentials.user,
    password: credentials.password,
    ssl,
    connectTimeout: 10000
  }
  const client = await mysql.createConnection(config)
  client._connectConfig = config
  client._threadId = client.threadId
  client._dbType = 'mysql'
  client._querylogikDatabase = credentials.database || config.database || ''
  return client
}

export async function disconnectFromDb(client) {
  if (client?._dbType === 'd1') { client.close(); return }
  if (client?._dbType === 'sqlite') {
    try { client.close() } catch {}
    return
  }
  if (client?._dbType === 'redis') {
    await disconnectFromRedis(client)
    return
  }
  try { await client.end() } catch {}
}

export function attachClientErrorHandler(client, onError) {
  if (client?._dbType === 'd1') return
  if (client?._dbType === 'sqlite') return
  client.on('error', onError)
}

export async function cancelActiveQuery(client) {
  if (client?._dbType === 'd1') { client.cancel(); return }
  if (client?._dbType === 'sqlite') {
    try { client.interrupt() } catch {}
    return
  }
  if (client?._dbType === 'redis') return
  if (client?._dbType === 'mysql') {
    const threadId = Number(client._threadId)
    if (!Number.isSafeInteger(threadId) || threadId <= 0 || !client?._connectConfig) return

    let cancelClient = null
    try {
      cancelClient = await mysql.createConnection(client._connectConfig)
      await cancelClient.query(`KILL QUERY ${threadId}`)
    } catch {
      // Cancellation is best-effort; Stop should not fail if a provider rejects it.
    } finally {
      if (cancelClient) cancelClient.end().catch(() => {})
    }
    return
  }

  const pid = client?._backendPid
  if (!pid || !client?._connectConfig) return

  const cancelClient = new Client(client._connectConfig)
  try {
    await cancelClient.connect()
    await cancelClient.query('SELECT pg_cancel_backend($1)', [pid])
  } catch {
    // Cancellation is best-effort; Stop should not fail if a provider rejects it.
  } finally {
    cancelClient.end().catch(() => {})
  }
}

function getFirstVerb(sql) {
  const stripped = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim()
  const [firstToken = ''] = stripped.split(/\s+/)
  return firstToken.toUpperCase()
}

function stripSqlLiterals(sql) {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:\"\"|[^"])*"/g, '""')
}

function assertReadOnlySql(sql) {
  const normalized = stripSqlLiterals(sql).toUpperCase()
  if (/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|CALL|DO|COPY|VACUUM|ANALYZE|REFRESH|REINDEX)\b/.test(normalized)) {
    throw new Error('Only read-only SELECT queries are allowed through the AI agent.')
  }
}

export async function runQuery(client, sql) {
  if (client?._dbType === 'redis') {
    throw new Error('SQL is not available for Redis connections.')
  }
  const verb = getFirstVerb(sql)
  if (!READ_ONLY_VERBS.has(verb)) {
    throw new Error(`${verb || 'This query'} is not allowed through the AI agent.`)
  }
  assertReadOnlySql(sql)
  if (client?._dbType === 'd1') {
    // D1 accepts batches: deny additional statements and SQLite side-effect verbs.
    const clean = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;$/, '')
    if (clean.includes(';') || /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|PRAGMA|ATTACH|DETACH|REPLACE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(clean)) throw new Error('Only a single read-only SELECT query is allowed through the AI agent.')
    return client.execute(sql)
  }
  if (client?._dbType === 'sqlite') {
    const stmt = client.prepare(sql)
    return normalizeSqliteResult(stmt)
  }
  if (client?._dbType === 'mysql') {
    const [rows, fields] = await client.query({ sql, rowsAsArray: true })
    return normalizeMysqlResult(rows, fields)
  }
  const result = await client.query(sql)
  const columns = result.fields.map(f => f.name)
  const rows = result.rows.map(row => columns.map(col => row[col]))
  return { columns, rows, rowCount: result.rowCount }
}

export async function runQueryUnrestricted(client, sql) {
  if (client?._dbType === 'd1') return client.execute(sql)
  if (client?._dbType === 'redis') {
    throw new Error('SQL is not available for Redis connections.')
  }
  if (client?._dbType === 'sqlite') {
    const stmt = client.prepare(sql)
    if (stmt.reader) return normalizeSqliteResult(stmt)
    const info = stmt.run()
    return {
      columns: ['changes', 'lastInsertRowid'],
      rows: [[info.changes, Number(info.lastInsertRowid)]],
      rowCount: 1
    }
  }
  if (client?._dbType === 'mysql') {
    const [rows, fields] = await client.query({ sql, rowsAsArray: true })
    return normalizeMysqlResult(rows, fields)
  }
  const result = await client.query(sql)
  const columns = result.fields.map(f => f.name)
  const rows = result.rows.map(row => columns.map(col => row[col]))
  return { columns, rows, rowCount: result.rowCount }
}

function normalizeSqliteResult(stmt) {
  const rows = stmt.all()
  let columns = []
  try {
    columns = stmt.reader ? stmt.columns().map(column => column.name) : []
  } catch {
    columns = []
  }
  if (columns.length === 0 && rows[0] && typeof rows[0] === 'object') {
    columns = Object.keys(rows[0])
  }
  return {
    columns,
    rows: rows.map(row => columns.map(column => row?.[column] ?? null)),
    rowCount: rows.length
  }
}

function normalizeMysqlResult(rows, fields) {
  const columns = Array.isArray(fields) ? fields.map(field => field.name) : []
  const rowArray = Array.isArray(rows) ? rows : []
  if (columns.length === 0) {
    return {
      columns: [],
      rows: [],
      rowCount: Number.isFinite(rows?.affectedRows) ? rows.affectedRows : rowArray.length
    }
  }
  return {
    columns,
    rows: rowArray.map(row => Array.isArray(row) ? row : columns.map(col => row?.[col] ?? null)),
    rowCount: rowArray.length
  }
}

export async function getSchema(client, dbType = 'postgres') {
  if (String(dbType || '').toLowerCase() === 'redis' || client?._dbType === 'redis') {
    return getRedisKeyspace(client)
  }
  const tables = await getSchemaTree(client, dbType)
  const schemaParts = []

  for (const { schema, name, type, columns = [] } of tables.slice(0, 40)) {
    const cols = columns
      .map(c => `  ${c.name} ${c.dataType}${c.nullable === false ? ' NOT NULL' : ''}`)
      .join(',\n')

    const tableRef = schema === 'public' ? name : `${schema}.${name}`
    const objectType = type === 'materialized_view'
      ? 'MATERIALIZED VIEW'
      : type === 'view' ? 'VIEW' : 'TABLE'
    schemaParts.push(`CREATE ${objectType} ${tableRef} (\n${cols}\n);`)
  }

  return schemaParts.join('\n\n')
}

export async function getSchemaTree(client, dbType = 'postgres') {
  const normalizedDbType = String(dbType || 'postgres').toLowerCase()
  if (normalizedDbType === 'sqlite' || normalizedDbType === 'd1') {
    return getSchemaTreeSqlite(client)
  }
  if (normalizedDbType === 'mysql') {
    return getSchemaTreeMysql(client)
  }
  if (normalizedDbType === 'redis') {
    return []
  }

  const tablesResult = await client.query(`
    SELECT
      n.nspname AS table_schema,
      c.relname AS table_name,
      CASE c.relkind
        WHEN 'r' THEN 'BASE TABLE'
        WHEN 'p' THEN 'BASE TABLE'
        WHEN 'v' THEN 'VIEW'
        WHEN 'm' THEN 'MATERIALIZED VIEW'
        ELSE 'BASE TABLE'
      END AS table_type
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm')
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp_%'
      AND n.nspname NOT LIKE 'pg_toast_temp_%'
    ORDER BY n.nspname, c.relname
  `)

  const columnDefaultExpression = normalizedDbType === 'redshift'
    ? 'NULL AS column_default'
    : 'pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS column_default'

  const columnsResult = await client.query(`
    SELECT
      n.nspname AS table_schema,
      c.relname AS table_name,
      a.attname AS column_name,
      pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
      CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
      ${columnDefaultExpression}
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_catalog.pg_attrdef d
      ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0
      AND NOT a.attisdropped
      AND c.relkind IN ('r', 'p', 'v', 'm')
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp_%'
      AND n.nspname NOT LIKE 'pg_toast_temp_%'
    ORDER BY n.nspname, c.relname, a.attnum
  `)

  const columnsByTable = new Map()
  for (const column of columnsResult.rows) {
    const key = `${column.table_schema}.${column.table_name}`
    const columns = columnsByTable.get(key) || []
    columns.push({
      name: column.column_name,
      dataType: column.data_type,
      nullable: column.is_nullable === 'YES',
      default: column.column_default
    })
    columnsByTable.set(key, columns)
  }

  return tablesResult.rows.map(table => {
    const key = `${table.table_schema}.${table.table_name}`
    return {
      schema: table.table_schema,
      name: table.table_name,
      type: table.table_type === 'MATERIALIZED VIEW'
        ? 'materialized_view'
        : table.table_type === 'VIEW' ? 'view' : 'table',
      columns: columnsByTable.get(key) || []
    }
  })
}

async function getSchemaTreeSqlite(client) {
  const objects = await client.prepare(`
    SELECT name, type
    FROM sqlite_master
    WHERE type IN ('table', 'view')
      AND name NOT LIKE 'sqlite_%'
      ${client._dbType === 'd1' ? "AND name NOT GLOB '_cf_*'" : ''}
    ORDER BY name
  `).all()

  const tables = []
  for (const object of objects) {
    const quotedName = quoteSqliteIdentifier(object.name)
    const columns = await client.prepare(`PRAGMA table_info(${quotedName})`).all()
    tables.push({
      schema: 'main',
      name: object.name,
      type: object.type === 'view' ? 'view' : 'table',
      columns: columns.map(column => ({
        name: column.name,
        dataType: column.type || 'TEXT',
        nullable: column.notnull === 0,
        default: column.dflt_value
      }))
    })
  }
  return tables
}

async function getSchemaTreeMysql(client) {
  const database = client?._querylogikDatabase || client?._connectConfig?.database || ''
  const tableWhere = database
    ? 'TABLE_SCHEMA = ?'
    : `TABLE_SCHEMA NOT IN (${MYSQL_SYSTEM_SCHEMAS.map(() => '?').join(', ')})`
  const tableParams = database ? [database] : MYSQL_SYSTEM_SCHEMAS

  const [tablesRows] = await client.query(`
    SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
    FROM information_schema.TABLES
    WHERE ${tableWhere}
    ORDER BY TABLE_SCHEMA, TABLE_NAME
  `, tableParams)

  const [columnsRows] = await client.query(`
    SELECT
      TABLE_SCHEMA,
      TABLE_NAME,
      COLUMN_NAME,
      COLUMN_TYPE AS data_type,
      IS_NULLABLE,
      COLUMN_DEFAULT
    FROM information_schema.COLUMNS
    WHERE ${tableWhere}
    ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
  `, tableParams)

  const columnsByTable = new Map()
  for (const column of columnsRows) {
    const key = `${column.TABLE_SCHEMA}.${column.TABLE_NAME}`
    const columns = columnsByTable.get(key) || []
    columns.push({
      name: column.COLUMN_NAME,
      dataType: column.data_type,
      nullable: column.IS_NULLABLE === 'YES',
      default: column.COLUMN_DEFAULT
    })
    columnsByTable.set(key, columns)
  }

  return tablesRows.map(table => {
    const key = `${table.TABLE_SCHEMA}.${table.TABLE_NAME}`
    return {
      schema: table.TABLE_SCHEMA,
      name: table.TABLE_NAME,
      type: table.TABLE_TYPE === 'VIEW' ? 'view' : 'table',
      columns: columnsByTable.get(key) || []
    }
  })
}

export async function getTableSchema(client, tableRef = {}, dbType = 'postgres') {
  const normalizedDbType = String(dbType || 'postgres').toLowerCase()
  if (normalizedDbType === 'redis') {
    throw new Error('Table schema is not available for Redis connections.')
  }
  if (normalizedDbType === 'sqlite' || normalizedDbType === 'd1') {
    return getTableSchemaSqlite(client, tableRef)
  }
  if (normalizedDbType === 'mysql') {
    return getTableSchemaMysql(client, tableRef)
  }
  if (normalizedDbType === 'redshift') {
    return getTableSchemaRedshift(client, tableRef)
  }

  const schema = tableRef.schema || 'public'
  const name = tableRef.name
  if (!name) throw new Error('Table name is required')

  const tableResult = await client.query(`
    SELECT
      c.oid,
      n.nspname AS table_schema,
      c.relname AS table_name,
      CASE c.relkind
        WHEN 'v' THEN 'view'
        WHEN 'm' THEN 'materialized_view'
        WHEN 'f' THEN 'foreign_table'
        ELSE 'table'
      END AS table_type,
      obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1
      AND c.relname = $2
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    LIMIT 1
  `, [schema, name])

  const table = tableResult.rows[0]
  if (!table) throw new Error(`Table not found: ${schema}.${name}`)

  const columnsResult = await client.query(`
    SELECT
      cols.ordinal_position,
      cols.column_name,
      cols.data_type,
      cols.udt_schema,
      cols.udt_name,
      cols.is_nullable,
      cols.column_default,
      cols.character_maximum_length,
      cols.numeric_precision,
      cols.numeric_scale,
      cols.datetime_precision,
      cols.is_identity,
      cols.identity_generation,
      cols.is_generated,
      cols.generation_expression,
      pg_catalog.col_description($3::oid, attrs.attnum) AS comment
    FROM information_schema.columns cols
    LEFT JOIN pg_attribute attrs
      ON attrs.attrelid = $3::oid
      AND attrs.attname = cols.column_name
      AND attrs.attnum > 0
      AND NOT attrs.attisdropped
    WHERE cols.table_schema = $1
      AND cols.table_name = $2
    ORDER BY cols.ordinal_position
  `, [schema, name, table.oid])

  const constraintsResult = await client.query(`
    SELECT
      tc.constraint_name,
      tc.constraint_type,
      kcu.column_name,
      kcu.ordinal_position,
      cc.check_clause
    FROM information_schema.table_constraints tc
    LEFT JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_schema = tc.constraint_schema
      AND kcu.constraint_name = tc.constraint_name
      AND kcu.table_schema = tc.table_schema
      AND kcu.table_name = tc.table_name
    LEFT JOIN information_schema.check_constraints cc
      ON cc.constraint_schema = tc.constraint_schema
      AND cc.constraint_name = tc.constraint_name
    WHERE tc.table_schema = $1
      AND tc.table_name = $2
    ORDER BY tc.constraint_name, kcu.ordinal_position NULLS LAST
  `, [schema, name])

  const foreignKeysResult = await client.query(`
    SELECT
      con.conname AS constraint_name,
      src_att.attname AS column_name,
      key_pos.n AS ordinal_position,
      ref_ns.nspname AS referenced_schema,
      ref_cls.relname AS referenced_table,
      ref_att.attname AS referenced_column,
      CASE con.confupdtype
        WHEN 'a' THEN 'NO ACTION'
        WHEN 'r' THEN 'RESTRICT'
        WHEN 'c' THEN 'CASCADE'
        WHEN 'n' THEN 'SET NULL'
        WHEN 'd' THEN 'SET DEFAULT'
      END AS update_rule,
      CASE con.confdeltype
        WHEN 'a' THEN 'NO ACTION'
        WHEN 'r' THEN 'RESTRICT'
        WHEN 'c' THEN 'CASCADE'
        WHEN 'n' THEN 'SET NULL'
        WHEN 'd' THEN 'SET DEFAULT'
      END AS delete_rule
    FROM pg_constraint con
    JOIN pg_class src_cls ON src_cls.oid = con.conrelid
    JOIN pg_namespace src_ns ON src_ns.oid = src_cls.relnamespace
    JOIN pg_class ref_cls ON ref_cls.oid = con.confrelid
    JOIN pg_namespace ref_ns ON ref_ns.oid = ref_cls.relnamespace
    JOIN generate_subscripts(con.conkey, 1) AS key_pos(n) ON TRUE
    JOIN pg_attribute src_att
      ON src_att.attrelid = con.conrelid
      AND src_att.attnum = con.conkey[key_pos.n]
    JOIN pg_attribute ref_att
      ON ref_att.attrelid = con.confrelid
      AND ref_att.attnum = con.confkey[key_pos.n]
    WHERE con.contype = 'f'
      AND src_ns.nspname = $1
      AND src_cls.relname = $2
    ORDER BY con.conname, key_pos.n
  `, [schema, name])

  const indexesResult = await client.query(`
    SELECT
      i.relname AS index_name,
      ix.indisunique AS is_unique,
      ix.indisprimary AS is_primary,
      pg_get_indexdef(ix.indexrelid) AS definition,
      array_remove(array_agg(a.attname ORDER BY key_ordinal.ordinality), NULL) AS columns
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    LEFT JOIN unnest(ix.indkey) WITH ORDINALITY AS key_ordinal(attnum, ordinality) ON TRUE
    LEFT JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = key_ordinal.attnum
    WHERE ix.indrelid = $1::oid
    GROUP BY i.relname, ix.indisunique, ix.indisprimary, ix.indexrelid
    ORDER BY i.relname
  `, [table.oid])

  const constraintsByName = new Map()
  for (const row of constraintsResult.rows) {
    const existing = constraintsByName.get(row.constraint_name) || {
      name: row.constraint_name,
      type: row.constraint_type,
      columns: [],
      checkClause: row.check_clause || null
    }
    if (row.column_name) existing.columns.push(row.column_name)
    constraintsByName.set(row.constraint_name, existing)
  }

  const foreignKeysByName = new Map()
  for (const row of foreignKeysResult.rows) {
    const existing = foreignKeysByName.get(row.constraint_name) || {
      name: row.constraint_name,
      columns: [],
      referencedSchema: row.referenced_schema,
      referencedTable: row.referenced_table,
      referencedColumns: [],
      updateRule: row.update_rule,
      deleteRule: row.delete_rule
    }
    existing.columns.push(row.column_name)
    existing.referencedColumns.push(row.referenced_column)
    foreignKeysByName.set(row.constraint_name, existing)
  }

  const primaryKey = [...constraintsByName.values()]
    .find(constraint => constraint.type === 'PRIMARY KEY')

  return {
    schema: table.table_schema,
    name: table.table_name,
    type: table.table_type,
    comment: table.comment,
    columns: columnsResult.rows.map(column => ({
      name: column.column_name,
      ordinalPosition: column.ordinal_position,
      dataType: column.data_type,
      udtSchema: column.udt_schema,
      udtName: column.udt_name,
      nullable: column.is_nullable === 'YES',
      default: column.column_default,
      characterMaximumLength: column.character_maximum_length,
      numericPrecision: column.numeric_precision,
      numericScale: column.numeric_scale,
      datetimePrecision: column.datetime_precision,
      identity: column.is_identity === 'YES'
        ? { generation: column.identity_generation }
        : null,
      generated: column.is_generated === 'ALWAYS'
        ? { expression: column.generation_expression }
        : null,
      comment: column.comment
    })),
    primaryKey: primaryKey
      ? { name: primaryKey.name, columns: primaryKey.columns }
      : null,
    foreignKeys: [...foreignKeysByName.values()],
    indexes: indexesResult.rows.map(index => ({
      name: index.index_name,
      columns: index.columns || [],
      unique: index.is_unique,
      primary: index.is_primary,
      definition: index.definition
    })),
    constraints: [...constraintsByName.values()]
  }
}

function quoteSqliteIdentifier(identifier = '') {
  return `"${String(identifier).replace(/"/g, '""')}"`
}

async function getTableSchemaSqlite(client, tableRef = {}) {
  const name = tableRef.name
  if (!name) throw new Error('Table name is required')

  const quotedName = quoteSqliteIdentifier(name)
  const columns = await client.prepare(`PRAGMA table_info(${quotedName})`).all()
  if (columns.length === 0) throw new Error(`Table not found: ${name}`)

  const tableRows = await client.prepare(`
    SELECT type
    FROM sqlite_master
    WHERE name = ?
      AND type IN ('table', 'view')
    LIMIT 1
  `).all(name)
  const objectType = tableRows[0]?.type === 'view' ? 'view' : 'table'

  const foreignKeys = await client.prepare(`PRAGMA foreign_key_list(${quotedName})`).all()
  const indexList = objectType === 'table'
    ? await client.prepare(`PRAGMA index_list(${quotedName})`).all()
    : []
  const indexes = []
  for (const index of indexList) {
    const indexColumns = await client.prepare(`PRAGMA index_info(${quoteSqliteIdentifier(index.name)})`).all()
    indexes.push({
      name: index.name,
      columns: indexColumns.map(column => column.name).filter(Boolean),
      unique: index.unique === 1,
      primary: index.origin === 'pk',
      definition: null
    })
  }
  const pkColumns = columns.filter(column => column.pk > 0).sort((a, b) => a.pk - b.pk)

  return {
    schema: 'main',
    name,
    type: objectType,
    comment: null,
    columns: columns.map((column, index) => ({
      name: column.name,
      ordinalPosition: index + 1,
      dataType: column.type || 'TEXT',
      udtSchema: null,
      udtName: column.type || 'TEXT',
      nullable: column.notnull === 0,
      default: column.dflt_value,
      characterMaximumLength: null,
      numericPrecision: null,
      numericScale: null,
      datetimePrecision: null,
      identity: null,
      generated: null,
      comment: null
    })),
    primaryKey: pkColumns.length > 0
      ? { name: 'PRIMARY KEY', columns: pkColumns.map(column => column.name) }
      : null,
    foreignKeys: foreignKeys.map(foreignKey => ({
      name: `fk_${name}_${foreignKey.id}`,
      columns: [foreignKey.from],
      referencedSchema: 'main',
      referencedTable: foreignKey.table,
      referencedColumns: [foreignKey.to].filter(Boolean),
      updateRule: foreignKey.on_update,
      deleteRule: foreignKey.on_delete
    })),
    indexes,
    constraints: []
  }
}

function escapeMysqlIdentifier(identifier = '') {
  return String(identifier).replace(/`/g, '``')
}

async function getTableSchemaMysql(client, tableRef = {}) {
  const schema = tableRef.schema || client?._querylogikDatabase || client?._connectConfig?.database || ''
  const name = tableRef.name
  if (!schema) throw new Error('Database name is required')
  if (!name) throw new Error('Table name is required')

  const [tables] = await client.query(`
    SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = ?
      AND TABLE_NAME = ?
    LIMIT 1
  `, [schema, name])

  const table = tables[0]
  if (!table) throw new Error(`Table not found: ${schema}.${name}`)

  const [columns] = await client.query(`
    SELECT
      COLUMN_NAME,
      ORDINAL_POSITION,
      COLUMN_TYPE,
      DATA_TYPE,
      IS_NULLABLE,
      COLUMN_DEFAULT,
      CHARACTER_MAXIMUM_LENGTH,
      NUMERIC_PRECISION,
      NUMERIC_SCALE,
      DATETIME_PRECISION,
      EXTRA,
      COLUMN_COMMENT,
      GENERATION_EXPRESSION
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = ?
      AND TABLE_NAME = ?
    ORDER BY ORDINAL_POSITION
  `, [schema, name])

  const [constraintRows] = await client.query(`
    SELECT
      tc.CONSTRAINT_NAME,
      tc.CONSTRAINT_TYPE,
      kcu.COLUMN_NAME,
      kcu.ORDINAL_POSITION
    FROM information_schema.TABLE_CONSTRAINTS tc
    LEFT JOIN information_schema.KEY_COLUMN_USAGE kcu
      ON kcu.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
      AND kcu.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
      AND kcu.TABLE_SCHEMA = tc.TABLE_SCHEMA
      AND kcu.TABLE_NAME = tc.TABLE_NAME
    WHERE tc.TABLE_SCHEMA = ?
      AND tc.TABLE_NAME = ?
    ORDER BY tc.CONSTRAINT_NAME, kcu.ORDINAL_POSITION
  `, [schema, name])

  const [foreignKeyRows] = await client.query(`
    SELECT
      kcu.CONSTRAINT_NAME,
      kcu.COLUMN_NAME,
      kcu.ORDINAL_POSITION,
      kcu.REFERENCED_TABLE_SCHEMA,
      kcu.REFERENCED_TABLE_NAME,
      kcu.REFERENCED_COLUMN_NAME,
      rc.UPDATE_RULE,
      rc.DELETE_RULE
    FROM information_schema.KEY_COLUMN_USAGE kcu
    JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
      ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
      AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
    WHERE kcu.TABLE_SCHEMA = ?
      AND kcu.TABLE_NAME = ?
      AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
    ORDER BY kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION
  `, [schema, name])

  const [indexRows] = await client.query(
    `SHOW INDEX FROM \`${escapeMysqlIdentifier(schema)}\`.\`${escapeMysqlIdentifier(name)}\``
  )

  const constraintsByName = new Map()
  for (const row of constraintRows) {
    const existing = constraintsByName.get(row.CONSTRAINT_NAME) || {
      name: row.CONSTRAINT_NAME,
      type: row.CONSTRAINT_TYPE,
      columns: [],
      checkClause: null
    }
    if (row.COLUMN_NAME) existing.columns.push(row.COLUMN_NAME)
    constraintsByName.set(row.CONSTRAINT_NAME, existing)
  }

  const foreignKeysByName = new Map()
  for (const row of foreignKeyRows) {
    const existing = foreignKeysByName.get(row.CONSTRAINT_NAME) || {
      name: row.CONSTRAINT_NAME,
      columns: [],
      referencedSchema: row.REFERENCED_TABLE_SCHEMA,
      referencedTable: row.REFERENCED_TABLE_NAME,
      referencedColumns: [],
      updateRule: row.UPDATE_RULE,
      deleteRule: row.DELETE_RULE
    }
    existing.columns.push(row.COLUMN_NAME)
    existing.referencedColumns.push(row.REFERENCED_COLUMN_NAME)
    foreignKeysByName.set(row.CONSTRAINT_NAME, existing)
  }

  const indexesByName = new Map()
  for (const row of indexRows) {
    const existing = indexesByName.get(row.Key_name) || {
      name: row.Key_name,
      columns: [],
      unique: row.Non_unique === 0,
      primary: row.Key_name === 'PRIMARY',
      definition: null
    }
    existing.columns[row.Seq_in_index - 1] = row.Column_name
    indexesByName.set(row.Key_name, existing)
  }

  const primaryKey = [...constraintsByName.values()]
    .find(constraint => constraint.type === 'PRIMARY KEY')

  return {
    schema: table.TABLE_SCHEMA,
    name: table.TABLE_NAME,
    type: table.TABLE_TYPE === 'VIEW' ? 'view' : 'table',
    comment: table.TABLE_COMMENT || null,
    columns: columns.map(column => ({
      name: column.COLUMN_NAME,
      ordinalPosition: column.ORDINAL_POSITION,
      dataType: column.COLUMN_TYPE || column.DATA_TYPE,
      udtSchema: null,
      udtName: column.DATA_TYPE,
      nullable: column.IS_NULLABLE === 'YES',
      default: column.COLUMN_DEFAULT,
      characterMaximumLength: column.CHARACTER_MAXIMUM_LENGTH,
      numericPrecision: column.NUMERIC_PRECISION,
      numericScale: column.NUMERIC_SCALE,
      datetimePrecision: column.DATETIME_PRECISION,
      identity: String(column.EXTRA || '').includes('auto_increment')
        ? { generation: 'auto_increment' }
        : null,
      generated: column.GENERATION_EXPRESSION
        ? { expression: column.GENERATION_EXPRESSION }
        : null,
      comment: column.COLUMN_COMMENT || null
    })),
    primaryKey: primaryKey
      ? { name: primaryKey.name, columns: primaryKey.columns }
      : null,
    foreignKeys: [...foreignKeysByName.values()],
    indexes: [...indexesByName.values()].map(index => ({
      ...index,
      columns: index.columns.filter(Boolean)
    })),
    constraints: [...constraintsByName.values()]
  }
}

async function getTableSchemaRedshift(client, tableRef = {}) {
  const schema = tableRef.schema || 'public'
  const name = tableRef.name
  if (!name) throw new Error('Table name is required')

  const columnsResult = await client.query(`
    SELECT
      column_name,
      data_type,
      is_nullable,
      column_default,
      character_maximum_length,
      numeric_precision,
      numeric_scale
    FROM information_schema.columns
    WHERE table_schema = $1
      AND table_name = $2
    ORDER BY ordinal_position
  `, [schema, name])

  if (columnsResult.rows.length === 0) throw new Error(`Table not found: ${schema}.${name}`)

  return {
    schema,
    name,
    type: 'table',
    comment: null,
    columns: columnsResult.rows.map((column, index) => ({
      name: column.column_name,
      ordinalPosition: index + 1,
      dataType: column.data_type,
      udtSchema: null,
      udtName: column.data_type,
      nullable: column.is_nullable === 'YES',
      default: column.column_default,
      characterMaximumLength: column.character_maximum_length,
      numericPrecision: column.numeric_precision,
      numericScale: column.numeric_scale,
      datetimePrecision: null,
      identity: null,
      generated: null,
      comment: null
    })),
    primaryKey: null,
    foreignKeys: [],
    indexes: [],
    constraints: []
  }
}
