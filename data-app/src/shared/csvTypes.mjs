export function typeFamily(type) {
  const t = String(type).toLowerCase()
  if (/\[\]$/.test(t)) return 'text'
  if (/^(bool|boolean|tinyint\(1\))$/.test(t)) return 'boolean'
  if (/^(smallint|bigint|integer|int|int2|int4|int8|tinyint|mediumint)(\b|\()/.test(t)) return 'integer'
  if (/^(numeric|decimal|real|double|float)/.test(t)) return 'number'
  if (/^(timestamp|datetime)/.test(t)) return 'timestamp'
  if (t === 'date') return 'date'
  if (/^jsonb?$/.test(t)) return 'json'
  return 'text'
}
