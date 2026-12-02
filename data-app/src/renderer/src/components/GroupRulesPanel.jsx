import { useEffect, useRef, useState } from 'react'

const buttonStyle = { padding: '5px 8px', border: '1px solid var(--color-border-tertiary)', borderRadius: 5, background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: 12 }

export default function GroupRulesPanel({ scopeKey, disabled }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editor, setEditor] = useState(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    window.api.groupRulesGet(scopeKey).then(result => {
      if (!alive.current) return
      if (result.ok) setData(result)
      else setError(result.error)
    }).catch(() => { if (alive.current) setError('Could not load member rules.') })
    return () => { alive.current = false }
  }, [scopeKey])

  async function change(action) {
    setBusy(true)
    setError('')
    try {
      const result = await action()
      if (!alive.current) return
      if (result.ok) { setData(result); setEditor(null) }
      else setError(result.error)
    } catch {
      if (alive.current) setError('Could not save member rules.')
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <section style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border-tertiary)', maxHeight: 300, minHeight: 100, overflowY: 'auto', flexShrink: 1 }} aria-label="Inherited database rules">
      <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 8 }}>Database rules</div>
      {error && <p role="alert" style={{ fontSize: 12 }}>{error}</p>}
      {!data ? <p style={{ fontSize: 12 }}>Loading member rules…</p> : <>
        <label style={{ display: 'flex', gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={data.enabled} disabled={busy || disabled || !!editor}
            onChange={event => change(() => window.api.groupRulesSet(scopeKey, { enabled: event.target.checked }))} />
          Enable member rules
        </label>
        <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
          {data.enabled ? 'Original rules stay in sync and load only for databases the AI uses. Changes apply on the next message.' : 'Group rules stay unchanged. Enable to also use rules from each original connection. Review any rules already copied here for overlap.'}
        </p>
        {data.members.map(member => <details key={member.id} style={{ marginTop: 8, fontSize: 12 }}>
          <summary style={{ cursor: 'pointer', overflowWrap: 'anywhere' }}>{member.name} · {member.rules.length.toLocaleString()} characters{member.inherited ? '' : ' · off'}</summary>
          <label style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
            <input type="checkbox" checked={!data.excludedMemberIds.includes(member.id)} disabled={busy || disabled || !data.enabled || !!editor}
              onChange={event => change(() => window.api.groupRulesSet(scopeKey, { memberId: member.id, inherit: event.target.checked }))} />
            Inherit this database’s rules
          </label>
          {editor?.id === member.id ? <>
            <p>Editing the original connection’s rules. Saving updates every group that inherits them.</p>
            <textarea aria-label={`Original rules for ${member.name}`} spellCheck={false} value={editor.draft}
              disabled={busy || disabled} onChange={event => setEditor({ ...editor, draft: event.target.value })}
              style={{ width: '100%', boxSizing: 'border-box', minHeight: 160, resize: 'vertical', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button style={buttonStyle} disabled={busy || disabled} onClick={() => change(() => window.api.memberRulesSave(scopeKey, member.id, editor.draft, editor.original))}>Save original rules</button>
              <button style={buttonStyle} disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
            </div>
          </> : <>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 160, overflowY: 'auto', fontFamily: 'inherit', lineHeight: 1.5 }}>{member.rules || 'No Data Rules yet.'}</pre>
            <button style={buttonStyle} disabled={busy || disabled || !!editor} onClick={() => setEditor({ id: member.id, original: member.rules, draft: member.rules })}>Edit original rules</button>
          </>}
        </details>)}
      </>}
    </section>
  )
}
