export function slugMentionAlias(value, fallback) {
  const slug = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

export function assignMentionAliases(members = []) {
  const counts = new Map()
  return members.map((member, index) => {
    if (member.mentionAlias) return member
    const base = slugMentionAlias(member.name, `db-${index + 1}`)
    const count = (counts.get(base) || 0) + 1
    counts.set(base, count)
    return {
      ...member,
      mentionAlias: count === 1 ? base : `${base}-${count}`
    }
  })
}
