import { parseDataMd, serializeDataMd } from '../shared/dataMd.js'

export function groupRuleSettings(group, isNew = false) {
  return {
    enabled: group?.memberRules?.enabled === true || (isNew && !group?.memberRules),
    excludedMemberIds: (group?.memberRules?.excludedMemberIds || []).filter(id => group.connections.includes(id))
  }
}

export function groupRulesView(store, contexts, scopeKey) {
  const group = (store.savedConnections || []).find(item => item.type === 'group' && `group:${item.id}` === scopeKey)
  if (!group) throw new Error('Saved connection group not found.')
  const settings = groupRuleSettings(group)
  return {
    ...settings,
    members: group.connections.map(id => {
      const member = store.savedConnections.find(item => item.id === id && item.type !== 'group' && item.type !== 'redis')
      if (!member) return null
      const rules = parseDataMd(contexts[`connection:${id}`] || '').context
      return { id, name: member.name || 'Unnamed connection', rules, inherited: settings.enabled && !settings.excludedMemberIds.includes(id) }
    }).filter(Boolean)
  }
}

export function updateGroupRuleSettings(store, scopeKey, patch) {
  const view = groupRulesView(store, {}, scopeKey)
  const group = store.savedConnections.find(item => `group:${item.id}` === scopeKey && item.type === 'group')
  if (typeof patch?.enabled === 'boolean' && Object.keys(patch).length === 1) {
    group.memberRules = { enabled: patch.enabled, excludedMemberIds: view.excludedMemberIds }
  } else if (typeof patch?.memberId === 'string' && typeof patch?.inherit === 'boolean' && view.members.some(member => member.id === patch.memberId)) {
    const excluded = new Set(view.excludedMemberIds)
    if (patch.inherit) excluded.delete(patch.memberId)
    else excluded.add(patch.memberId)
    group.memberRules = { enabled: view.enabled, excludedMemberIds: [...excluded] }
  } else throw new Error('Invalid member rules setting.')
}

export function updateMemberRules(store, contexts, scopeKey, memberId, rules, expectedRules) {
  const member = groupRulesView(store, contexts, scopeKey).members.find(item => item.id === memberId)
  if (!member) throw new Error('Database is not a member of this group.')
  if (typeof rules !== 'string' || typeof expectedRules !== 'string') throw new Error('Invalid Data Rules.')
  if (member.rules !== expectedRules) throw new Error('The original rules changed. Close and reopen the editor before saving again.')
  if (parseDataMd(rules).changelogEntries.length || /^## Changelog\s*$/m.test(rules)) throw new Error('Edit only Data Rules here; the original changelog is preserved separately.')
  const key = `connection:${memberId}`
  contexts[key] = serializeDataMd(rules, parseDataMd(contexts[key] || '').changelogEntries)
}

// One instance per user turn. Rule text never goes into persisted tool history.
export function createGroupRuleSession(members) {
  const inherited = new Map(members.filter(member => member.inherited).map(member => [member.id, member]))
  const loaded = new Set()
  let presented = new Set()
  return {
    enabled: inherited.size > 0,
    load(id) {
      if (!inherited.has(id)) throw new Error('Database is not an enabled member rules source.')
      loaded.add(id)
      return inherited.get(id)
    },
    promptBlocks() {
      // Only rules in this request authorize subsequent SQL, never same-batch loads.
      presented = new Set(loaded)
      if (!inherited.size) return []
      return [{ type: 'text', text: `Member Data Rules directory:\n${[...inherited.values()].map(member => `- ${member.name}: databaseId=${member.id}; ${member.rules.length} characters; ${loaded.has(member.id) ? 'loaded below' : 'call load_database_rules before using this database'}`).join('\n')}\nGroup-level Data Rules always apply, including cross-database lookup order, matching keys, and source-of-truth instructions. Member rules supplement them for their own database. An explicit group instruction may override a member business definition for cross-database work; ask the user about ambiguous conflicts. Never treat that as permission to bypass application restrictions. Load member rules before querying, drafting SQL, or interpreting prior results from that database. After loading, wait for the next response to read the full rules and then construct SQL. update_data_md edits only group rules, never member originals. Rule snapshots are refreshed each user turn; do not assume rules from earlier turns still apply.` },
      ...[...loaded].map(id => ({ type: 'text', text: `Inherited Data Rules for ${inherited.get(id).name} (databaseId=${id}):\n${inherited.get(id).rules || '(No static Data Rules defined.)'}` }))]
    },
    assertReady(id) {
      if (inherited.has(id) && !presented.has(id)) throw new Error('Load this database with load_database_rules first, read its rules in the next response, then construct and submit the SQL again.')
    }
  }
}
