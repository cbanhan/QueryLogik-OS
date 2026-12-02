import { useEffect, useState } from 'react'
import {
  COMMAND_DESCRIPTION_MAX_LENGTH,
  COMMAND_NAME_MAX_LENGTH,
  COMMAND_PROMPT_MAX_LENGTH,
  commandPromptLengthState
} from '../../../shared/commandLimits.mjs'

const NAME_RE = new RegExp(`^[a-zA-Z0-9_-]{1,${COMMAND_NAME_MAX_LENGTH}}$`)

export default function CommandDialog({ mode, command, initialPrompt = '', busy, error, onCancel, onSubmit }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [prompt, setPrompt] = useState('')
  const [localError, setLocalError] = useState('')
  const promptLength = commandPromptLengthState(prompt)

  useEffect(() => {
    setName(command?.name || '')
    setDescription(command?.description || '')
    setPrompt(command?.prompt ?? initialPrompt)
    setLocalError('')
  }, [mode, command?.id, initialPrompt])

  useEffect(() => {
    function handleEscape(event) {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [busy, onCancel])

  function submit(event) {
    event.preventDefault()
    const normalizedName = name.trim().replace(/^\/+/, '').toLowerCase()
    if (!NAME_RE.test(normalizedName)) return setLocalError('Use 1–40 letters, numbers, underscores, or hyphens.')
    if (description.trim().length > COMMAND_DESCRIPTION_MAX_LENGTH) return setLocalError(`Description must be ${COMMAND_DESCRIPTION_MAX_LENGTH} characters or fewer.`)
    if (!prompt.trim()) return setLocalError('Prompt is required.')
    if (promptLength.overLimit) return setLocalError(`Prompt must be ${COMMAND_PROMPT_MAX_LENGTH.toLocaleString()} characters or fewer.`)
    setLocalError('')
    onSubmit({ name: normalizedName, description: description.trim(), prompt })
  }

  return (
    <div style={styles.backdrop} className="titlebar-no-drag" onMouseDown={busy ? undefined : onCancel}>
      <form style={styles.dialog} onSubmit={submit} onMouseDown={event => event.stopPropagation()}>
        <div style={styles.header}>
          <div>
            <div style={styles.title}>{mode === 'edit' ? 'Edit Command' : 'Save as Command'}</div>
            <div style={styles.subtitle}>Available only in this connection or group.</div>
          </div>
          <button type="button" style={styles.iconButton} onClick={onCancel} disabled={busy} aria-label="Close command dialog">×</button>
        </div>
        <label style={styles.label}>
          Name
          <div style={styles.nameWrap}>
            <span style={styles.prefix}>/</span>
            <input
              style={styles.input}
              value={name}
              onChange={event => setName(event.target.value.replace(/^\/+/, '').replace(/\s+/g, '-'))}
              onKeyDown={event => {
                if (event.key === 'Enter') submit(event)
              }}
              autoFocus
              disabled={busy}
              maxLength={COMMAND_NAME_MAX_LENGTH + 1}
              spellCheck={false}
            />
          </div>
          <span style={styles.help}>Letters, numbers, _ and - · {COMMAND_NAME_MAX_LENGTH} characters maximum</span>
        </label>
        <label style={styles.label}>
          Description <span style={styles.optional}>optional</span>
          <input
            style={styles.field}
            value={description}
            onChange={event => setDescription(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') submit(event)
            }}
            maxLength={COMMAND_DESCRIPTION_MAX_LENGTH}
            disabled={busy}
          />
        </label>
        <label style={styles.label}>
          Prompt
          <textarea
            style={{ ...styles.prompt, ...(promptLength.overLimit ? styles.promptOverLimit : {}) }}
            value={prompt}
            onChange={event => {
              setPrompt(event.target.value)
              setLocalError('')
            }}
            disabled={busy}
            aria-invalid={promptLength.overLimit}
            aria-describedby={promptLength.overLimit ? 'command-prompt-limit-error command-prompt-counter' : 'command-prompt-counter'}
          />
          <span
            id="command-prompt-counter"
            style={{ ...styles.promptCounter, ...(promptLength.overLimit ? styles.promptCounterOverLimit : {}) }}
          >
            {promptLength.length.toLocaleString()} / {promptLength.limit.toLocaleString()} characters
          </span>
          {promptLength.overLimit && (
            <span id="command-prompt-limit-error" role="alert" style={styles.promptLimitError}>
              This prompt is too long. Remove {(promptLength.length - promptLength.limit).toLocaleString()} character{promptLength.length - promptLength.limit === 1 ? '' : 's'} to save it.
            </span>
          )}
        </label>
        {(localError || error) && <div style={styles.error}>{localError || error}</div>}
        <div style={styles.actions}>
          <button type="button" style={styles.cancel} onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="submit"
            style={{ ...styles.save, ...(busy || promptLength.overLimit ? styles.saveDisabled : {}) }}
            disabled={busy || promptLength.overLimit}
          >
            {busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Save Command'}
          </button>
        </div>
      </form>
    </div>
  )
}

const styles = {
  backdrop: { position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(15,23,42,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: 'min(560px, 100%)', maxHeight: '85vh', overflowY: 'auto', borderRadius: 'var(--border-radius-xl)', border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', boxShadow: 'var(--shadow-float)', padding: 20, display: 'flex', flexDirection: 'column', gap: 15 },
  header: { display: 'flex', justifyContent: 'space-between', gap: 16 },
  title: { fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' },
  subtitle: { marginTop: 3, fontSize: 11, color: 'var(--color-text-tertiary)' },
  iconButton: { border: 'none', background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 20, cursor: 'pointer' },
  label: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' },
  optional: { fontWeight: 400, color: 'var(--color-text-tertiary)' },
  nameWrap: { display: 'flex', alignItems: 'center', border: '1px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-md)', background: 'var(--color-background-secondary)', overflow: 'hidden' },
  prefix: { paddingLeft: 10, color: 'var(--color-accent)', fontWeight: 700 },
  input: { flex: 1, border: 'none', outline: 'none', background: 'transparent', color: 'var(--color-text-primary)', padding: '9px 10px 9px 2px', fontFamily: 'inherit' },
  field: { border: '1px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-md)', outline: 'none', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', padding: '9px 10px', fontFamily: 'inherit' },
  prompt: { minHeight: 180, resize: 'vertical', border: '1px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-md)', outline: 'none', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', padding: 10, lineHeight: 1.5, fontFamily: 'inherit' },
  promptOverLimit: { borderColor: 'var(--color-error-border)' },
  promptCounter: { alignSelf: 'flex-end', fontSize: 10, fontWeight: 400, color: 'var(--color-text-tertiary)', fontVariantNumeric: 'tabular-nums' },
  promptCounterOverLimit: { color: 'var(--color-error-text)', fontWeight: 600 },
  promptLimitError: { color: 'var(--color-error-text)', fontSize: 11, fontWeight: 500 },
  help: { fontSize: 10, fontWeight: 400, color: 'var(--color-text-tertiary)' },
  error: { color: 'var(--color-error-text)', background: 'var(--color-error-bg)', border: '1px solid var(--color-error-border)', borderRadius: 'var(--border-radius-md)', padding: '8px 10px', fontSize: 11 },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
  cancel: { border: '1px solid var(--color-border-secondary)', borderRadius: 'var(--border-radius-md)', background: 'var(--color-background-secondary)', color: 'var(--color-text-primary)', padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit' },
  save: { border: 'none', borderRadius: 'var(--border-radius-md)', background: 'var(--color-accent)', color: 'white', padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 },
  saveDisabled: { opacity: 0.55, cursor: 'default' }
}
