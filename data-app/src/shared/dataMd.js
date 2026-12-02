export function parseDataMd(text) {
  const source = text || ''
  const marker = /^## Changelog\s*$/m
  const match = marker.exec(source)
  if (!match) return { context: source.trimEnd(), changelogEntries: [] }

  const context = source.slice(0, match.index).trimEnd()
  const changelogBlock = source.slice(match.index + match[0].length)
  const changelogEntries = changelogBlock
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)

  return { context, changelogEntries }
}

export function serializeDataMd(context, changelogEntries) {
  const contextPart = (context || '').trimEnd()
  if (!changelogEntries || changelogEntries.length === 0) return contextPart
  return `${contextPart}\n\n## Changelog\n${changelogEntries.join('\n')}`.trimStart()
}
