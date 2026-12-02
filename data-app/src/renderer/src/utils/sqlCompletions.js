const SIMPLE_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

const POSTGRES_RESERVED_WORDS = new Set([
  'all',
  'analyse',
  'analyze',
  'and',
  'any',
  'array',
  'as',
  'asc',
  'asymmetric',
  'authorization',
  'binary',
  'both',
  'case',
  'cast',
  'check',
  'collate',
  'collation',
  'column',
  'concurrently',
  'constraint',
  'create',
  'cross',
  'current_catalog',
  'current_date',
  'current_role',
  'current_schema',
  'current_time',
  'current_timestamp',
  'current_user',
  'default',
  'deferrable',
  'desc',
  'distinct',
  'do',
  'else',
  'end',
  'except',
  'false',
  'fetch',
  'for',
  'foreign',
  'freeze',
  'from',
  'full',
  'grant',
  'group',
  'having',
  'ilike',
  'in',
  'initially',
  'inner',
  'intersect',
  'into',
  'is',
  'isnull',
  'join',
  'lateral',
  'leading',
  'left',
  'like',
  'limit',
  'localtime',
  'localtimestamp',
  'natural',
  'not',
  'notnull',
  'null',
  'offset',
  'on',
  'only',
  'or',
  'order',
  'outer',
  'overlaps',
  'placing',
  'primary',
  'references',
  'returning',
  'right',
  'select',
  'session_user',
  'similar',
  'some',
  'symmetric',
  'table',
  'tablesample',
  'then',
  'to',
  'trailing',
  'true',
  'union',
  'unique',
  'user',
  'using',
  'variadic',
  'verbose',
  'when',
  'where',
  'window',
  'with'
])

const MYSQL_RESERVED_WORDS = new Set([
  'accessible',
  'add',
  'all',
  'alter',
  'analyze',
  'and',
  'as',
  'asc',
  'asensitive',
  'before',
  'between',
  'bigint',
  'binary',
  'blob',
  'both',
  'by',
  'call',
  'case',
  'change',
  'char',
  'check',
  'column',
  'condition',
  'constraint',
  'continue',
  'create',
  'cross',
  'current_date',
  'current_time',
  'current_timestamp',
  'current_user',
  'cursor',
  'database',
  'databases',
  'day_hour',
  'day_microsecond',
  'day_minute',
  'day_second',
  'decimal',
  'declare',
  'default',
  'delayed',
  'delete',
  'desc',
  'describe',
  'deterministic',
  'distinct',
  'div',
  'double',
  'drop',
  'dual',
  'each',
  'else',
  'elseif',
  'enclosed',
  'escaped',
  'exists',
  'exit',
  'explain',
  'false',
  'fetch',
  'float',
  'float4',
  'float8',
  'for',
  'force',
  'foreign',
  'from',
  'fulltext',
  'generated',
  'grant',
  'group',
  'having',
  'high_priority',
  'hour_microsecond',
  'hour_minute',
  'hour_second',
  'if',
  'ignore',
  'in',
  'index',
  'infile',
  'inner',
  'inout',
  'insert',
  'int',
  'int1',
  'int2',
  'int3',
  'int4',
  'int8',
  'integer',
  'interval',
  'into',
  'io_after_gtids',
  'io_before_gtids',
  'is',
  'iterate',
  'join',
  'key',
  'keys',
  'kill',
  'leading',
  'leave',
  'left',
  'like',
  'limit',
  'linear',
  'lines',
  'load',
  'localtime',
  'localtimestamp',
  'lock',
  'long',
  'longblob',
  'longtext',
  'loop',
  'low_priority',
  'master_bind',
  'match',
  'maxvalue',
  'mediumblob',
  'mediumint',
  'mediumtext',
  'middleint',
  'minute_microsecond',
  'minute_second',
  'mod',
  'modifies',
  'natural',
  'not',
  'no_write_to_binlog',
  'null',
  'on',
  'optimize',
  'optimizer_costs',
  'or',
  'order',
  'out',
  'outer',
  'outfile',
  'partition',
  'precision',
  'primary',
  'procedure',
  'purge',
  'range',
  'read',
  'read_write',
  'reads',
  'real',
  'references',
  'regexp',
  'release',
  'rename',
  'repeat',
  'replace',
  'require',
  'resignal',
  'restrict',
  'return',
  'revoke',
  'right',
  'rlike',
  'schema',
  'schemas',
  'select',
  'sensitive',
  'separator',
  'set',
  'show',
  'signal',
  'smallint',
  'spatial',
  'specific',
  'sql',
  'sql_big_result',
  'sql_calc_found_rows',
  'sql_small_result',
  'sqlexception',
  'sqlstate',
  'sqlwarning',
  'ssl',
  'starting',
  'stored',
  'straight_join',
  'table',
  'terminated',
  'then',
  'tinyblob',
  'tinyint',
  'tinytext',
  'to',
  'trailing',
  'trigger',
  'true',
  'undo',
  'union',
  'unique',
  'unlock',
  'unsigned',
  'update',
  'use',
  'using',
  'utc_date',
  'utc_time',
  'utc_timestamp',
  'values',
  'varbinary',
  'varchar',
  'varcharacter',
  'virtual',
  'when',
  'where',
  'while',
  'with',
  'write',
  'xor',
  'year_month',
  'zerofill'
])

export const SQL_KEYWORD_COMPLETIONS = [
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'LEFT JOIN',
  'RIGHT JOIN',
  'INNER JOIN',
  'FULL JOIN',
  'GROUP BY',
  'ORDER BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'WITH',
  'UNION',
  'UNION ALL',
  'INSERT',
  'UPDATE',
  'DELETE',
  'RETURNING',
  'CREATE',
  'ALTER',
  'DROP',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'EXPLAIN'
].map(keyword => ({
  label: keyword,
  type: 'keyword',
  boost: 20
}))

export function quoteSqlIdentifier(identifier = '') {
  const value = String(identifier)
  if (
    SIMPLE_IDENTIFIER_PATTERN.test(value) &&
    !POSTGRES_RESERVED_WORDS.has(value.toLowerCase())
  ) {
    return value
  }
  return `"${value.replace(/"/g, '""')}"`
}

function quoteSqlIdentifierMysql(identifier = '') {
  const value = String(identifier)
  if (
    SIMPLE_IDENTIFIER_PATTERN.test(value) &&
    !MYSQL_RESERVED_WORDS.has(value.toLowerCase())
  ) {
    return value
  }
  return '`' + value.replace(/`/g, '``') + '`'
}

function quoteIdentifierForDialect(identifier, dialect = 'postgres') {
  return dialect === 'mysql'
    ? quoteSqlIdentifierMysql(identifier)
    : quoteSqlIdentifier(identifier)
}

function qualifiedIdentifier(parts, dialect = 'postgres') {
  return parts.map(part => quoteIdentifierForDialect(part, dialect)).join('.')
}

function columnDetail(table, column) {
  const pieces = [table.name]
  if (column.dataType) pieces.push(column.dataType)
  return pieces.join(' - ')
}

function schemaObjectCompletionType(table) {
  return table.type === 'view' || table.type === 'materialized_view' ? 'interface' : 'class'
}

function schemaObjectDetail(table, schema) {
  if (table.type === 'materialized_view') return `${schema}.materialized_view`
  if (table.type === 'view') return `${schema}.view`
  return `${schema}.table`
}

export function buildSqlSchemaCompletions(tables = [], config = {}) {
  const dialect = config.dialect === 'mysql' ? 'mysql' : 'postgres'
  const options = []
  const schemas = new Set()

  for (const table of tables) {
    if (!table?.name) continue

    const schema = table.schema || 'public'
    const tableApply = quoteIdentifierForDialect(table.name, dialect)
    const qualifiedTableApply = qualifiedIdentifier([schema, table.name], dialect)
    const tableType = schemaObjectCompletionType(table)

    if (!schemas.has(schema)) {
      schemas.add(schema)
      options.push({
        label: schema,
        apply: quoteIdentifierForDialect(schema, dialect),
        type: 'namespace',
        detail: 'schema',
        section: 'Schemas',
        kind: 'schema',
        boost: 60
      })
    }

    options.push({
      label: table.name,
      apply: tableApply,
      type: tableType,
      detail: schema,
      section: 'Tables & Views',
      kind: 'table',
      boost: 50
    })

    options.push({
      label: `${schema}.${table.name}`,
      apply: qualifiedTableApply,
      type: tableType,
      detail: schemaObjectDetail(table, schema),
      section: 'Tables & Views',
      kind: 'table',
      boost: 55
    })

    for (const column of table.columns || []) {
      if (!column?.name) continue

      options.push({
        label: column.name,
        apply: quoteIdentifierForDialect(column.name, dialect),
        type: 'property',
        detail: columnDetail(table, column),
        info: column.dataType || undefined,
        section: 'Columns',
        kind: 'column',
        boost: 5
      })

      options.push({
        label: `${table.name}.${column.name}`,
        apply: qualifiedIdentifier([table.name, column.name], dialect),
        type: 'property',
        detail: schema,
        info: column.dataType || undefined,
        section: 'Columns',
        kind: 'column',
        boost: 10
      })
    }
  }

  return options
}
