export function mentionTableLabel(table) {
  return table?.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table?.name
}

export function mentionToken(table, allTables = []) {
  const name = table?.name
  const sameName = allTables.filter(item => item?.name?.toLowerCase() === name?.toLowerCase())
  if (!table?.databaseId) return sameName.length > 1 ? mentionTableLabel(table) : name
  if (sameName.length <= 1) return name
  return `${table.databaseMentionAlias || table.databaseName || table.databaseId}.${mentionTableLabel(table)}`
}

export function extractMentionTokens(prompt) {
  const tokens = []
  const seen = new Set()
  for (const match of String(prompt || '').matchAll(/(^|[^a-z0-9_])@([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)/gi)) {
    const token = match[2]
    const key = token.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      tokens.push(token)
    }
  }
  return tokens
}

export function findMentionIssues(prompt, tables = []) {
  return extractMentionTokens(prompt).flatMap(token => {
    const key = token.toLowerCase()
    const exact = tables.filter(table => {
      const generated = mentionToken(table, tables)?.toLowerCase()
      const schemaQualified = mentionTableLabel(table)?.toLowerCase()
      return generated === key || (!table.databaseId && schemaQualified === key)
    })
    if (exact.length === 1) return []
    const simple = tables.filter(table => table?.name?.toLowerCase() === key)
    if (exact.length > 1 || simple.length > 1) return [{ token, type: 'ambiguous' }]
    return [{ token, type: 'missing' }]
  })
}
