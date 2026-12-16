import { useEffect, useId, useRef, useState } from 'react'
import { DEFAULT_MODEL_ID, MODEL_CATALOG } from '../../../shared/modelCatalog.mjs'
import './ModelPicker.css'

const olderIds = new Set(['claude-sonnet-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-6'])

export default function ModelPicker({ value, onChange, disabled, style, placement = 'above' }) {
  const [open, setOpen] = useState(false)
  const [olderOpen, setOlderOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  const panelId = useId()
  const selected = MODEL_CATALOG.find(model => model.id === value)
    || MODEL_CATALOG.find(model => model.id === DEFAULT_MODEL_ID)

  useEffect(() => {
    if (!open) return
    const dismiss = event => {
      if (!root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  function option(model) {
    return (
      <button
        type="button"
        key={model.id}
        className="model-picker-option"
        aria-pressed={selected.id === model.id}
        onClick={() => {
          onChange?.(model.id)
          setOpen(false)
          trigger.current?.focus()
        }}
      >
        <span>{model.label}</span>
        <span aria-hidden="true">{selected.id === model.id ? '✓' : ''}</span>
      </button>
    )
  }

  return (
    <div ref={root} className="model-picker" onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className="model-picker-trigger"
        style={style}
        disabled={disabled}
        aria-label={`Model: ${selected.label}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (!open) setOlderOpen(olderIds.has(selected.id))
          setOpen(!open)
        }}
      >
        {selected.label} <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div id={panelId} className={`model-picker-panel model-picker-panel-${placement}`} role="group" aria-label="Choose model">
          {MODEL_CATALOG.filter(model => !olderIds.has(model.id)).map(option)}
          <button
            type="button"
            className="model-picker-older"
            aria-expanded={olderOpen}
            aria-controls={`${panelId}-older`}
            onClick={() => setOlderOpen(!olderOpen)}
          >
            Older models <span aria-hidden="true">{olderOpen ? '▾' : '▸'}</span>
          </button>
          {olderOpen && <div id={`${panelId}-older`}>{MODEL_CATALOG.filter(model => olderIds.has(model.id)).map(option)}</div>}
        </div>
      )}
    </div>
  )
}
