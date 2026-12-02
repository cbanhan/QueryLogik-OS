import { useEffect, useState } from 'react'
import {
  CHAT_CHART_SIZE_OPTIONS,
  CHAT_FONT_OPTIONS,
  CHAT_FONT_SIZE_MAX,
  CHAT_FONT_SIZE_MIN,
  buildChatTypographyStyle,
  resolveChatFontFamily,
  validateChatSettings
} from '../chatTypography'

export default function ChatSettingsDialog({ initialSettings, onCancel, onSave }) {
  const [draft, setDraft] = useState(() => validateChatSettings(initialSettings))

  useEffect(() => {
    setDraft(validateChatSettings(initialSettings))
  }, [initialSettings?.collapseSqlQueries, initialSettings?.fontFamily, initialSettings?.fontSize, initialSettings?.chartSize, initialSettings?.idleTimeoutEnabled, initialSettings?.idleTimeoutMinutes])

  function updateFontSize(delta) {
    setDraft(prev => validateChatSettings({ ...prev, fontSize: prev.fontSize + delta }))
  }

  function handleSubmit(e) {
    e.preventDefault()
    onSave(validateChatSettings(draft))
  }

  const previewStyle = {
    ...styles.preview,
    ...buildChatTypographyStyle(draft.fontSize, draft.chartSize),
    fontFamily: resolveChatFontFamily(draft.fontFamily)
  }

  return (
    <div style={styles.dialogBackdrop} className="titlebar-no-drag" onMouseDown={onCancel}>
      <form style={styles.dialog} onSubmit={handleSubmit} onMouseDown={e => e.stopPropagation()}>
        <div style={styles.dialogHeader}>
          <div>
            <div style={styles.dialogTitle}>Settings</div>
            <div style={styles.dialogSubtitle}>Customize chat display and connection inactivity.</div>
          </div>
          <button type="button" style={styles.dialogCloseBtn} onClick={onCancel} aria-label="Close settings">
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M3.2 3.2l7.6 7.6M10.8 3.2l-7.6 7.6" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <label style={styles.field}>
          <span style={styles.fieldLabel}>Font family</span>
          <select
            style={styles.select}
            value={draft.fontFamily}
            onChange={e => setDraft(prev => validateChatSettings({ ...prev, fontFamily: e.target.value }))}
          >
            {CHAT_FONT_OPTIONS.map(option => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>

        <div style={styles.field}>
          <span style={styles.fieldLabel}>Font size</span>
          <div style={styles.stepper}>
            <button
              type="button"
              style={styles.stepperBtn}
              onClick={() => updateFontSize(-1)}
              disabled={draft.fontSize <= CHAT_FONT_SIZE_MIN}
              aria-label="Decrease chat font size"
            >
              -
            </button>
            <span style={styles.sizeValue}>{draft.fontSize}px</span>
            <button
              type="button"
              style={styles.stepperBtn}
              onClick={() => updateFontSize(1)}
              disabled={draft.fontSize >= CHAT_FONT_SIZE_MAX}
              aria-label="Increase chat font size"
            >
              +
            </button>
          </div>
        </div>

        <div style={styles.field}>
          <span style={styles.fieldLabel}>Chart size</span>
          <div style={styles.segmented}>
            {CHAT_CHART_SIZE_OPTIONS.map(option => {
              const active = draft.chartSize === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  style={{ ...styles.segmentBtn, ...(active ? styles.segmentBtnActive : {}) }}
                  onClick={() => setDraft(prev => validateChatSettings({ ...prev, chartSize: option.id }))}
                  aria-pressed={active}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        </div>

        <label style={styles.field}>
          <span style={styles.fieldLabel}>Collapse SQL queries</span>
          <input type="checkbox" role="switch" checked={draft.collapseSqlQueries}
            onChange={e => setDraft(prev => ({ ...prev, collapseSqlQueries: e.target.checked }))} />
        </label>

        <label style={styles.field}>
          <span style={styles.fieldLabel}>Disconnect when inactive</span>
          <input type="checkbox" role="switch" checked={draft.idleTimeoutEnabled}
            onChange={e => setDraft(prev => ({ ...prev, idleTimeoutEnabled: e.target.checked }))} />
        </label>
        {draft.idleTimeoutEnabled ? (
          <label style={styles.field}>
            <span style={styles.fieldLabel}>Inactivity timeout (minutes)</span>
            <input type="number" min="1" max="1440" step="1" required style={{ ...styles.select, width: 100, minWidth: 100 }}
              value={draft.idleTimeoutMinutes}
              onChange={e => setDraft(prev => ({ ...prev, idleTimeoutMinutes: e.target.value }))} />
          </label>
        ) : (
          <p style={{ ...styles.dialogSubtitle, margin: 0 }}>
            With no timeout, leaving a connection open for too long may cause connection issues.
          </p>
        )}

        <div style={previewStyle} className="chat-typography">
          <div style={styles.previewUser}>How many completed orders did we have last week?</div>
          <div style={styles.previewAssistant}>
            <p style={styles.previewParagraph}>Completed orders were up 12% week over week.</p>
            <ul style={styles.previewList}>
              <li>North America led the increase.</li>
              <li>Refunded orders were excluded.</li>
            </ul>
          </div>
          <div style={styles.previewTool}>
            <div style={styles.previewToolHeader}>Query ran</div>
            {!draft.collapseSqlQueries && <pre style={styles.previewSql}>select count(*) from orders where status = 'complete';</pre>}
          </div>
          <table className="md-table">
            <thead>
              <tr><th>Region</th><th>Orders</th></tr>
            </thead>
            <tbody>
              <tr><td>NA</td><td>1,284</td></tr>
              <tr><td>EU</td><td>892</td></tr>
            </tbody>
          </table>
          <div style={styles.previewChart}>
            <div style={styles.previewChartHeader}>Revenue by week</div>
            <div style={styles.previewChartPlot}>
              {[42, 68, 56, 82, 74, 92].map((height, index) => (
                <span key={index} style={{ ...styles.previewChartBar, height: `${height}%` }} />
              ))}
            </div>
          </div>
        </div>

        <div style={styles.dialogActions}>
          <button type="button" style={styles.dialogCancelBtn} onClick={onCancel}>Cancel</button>
          <button type="submit" style={styles.dialogSaveBtn}>Save</button>
        </div>
      </form>
    </div>
  )
}

const styles = {
  dialogBackdrop: {
    position: 'absolute',
    inset: 0,
    zIndex: 2000,
    background: 'rgba(15, 23, 42, 0.28)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24
  },
  dialog: {
    width: 460,
    maxHeight: 'calc(100vh - 48px)',
    overflowY: 'auto',
    maxWidth: '100%',
    borderRadius: 'var(--border-radius-lg)',
    border: '1px solid var(--color-glass-border)',
    background: 'var(--color-background-primary)',
    boxShadow: 'var(--shadow-float)',
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 12
  },
  dialogHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  dialogTitle: { fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 3 },
  dialogSubtitle: { fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.4 },
  dialogCloseBtn: {
    width: 24,
    height: 24,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-sm)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  field: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-secondary)'
  },
  select: {
    minWidth: 190,
    height: 32,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    outline: 'none',
    padding: '0 10px',
    fontSize: 12,
    fontFamily: 'inherit'
  },
  stepper: {
    display: 'flex',
    alignItems: 'center',
    gap: 8
  },
  stepperBtn: {
    width: 30,
    height: 30,
    border: '0.5px solid var(--color-border-secondary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
    fontSize: 14,
    fontWeight: 600
  },
  sizeValue: {
    width: 46,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--color-text-primary)'
  },
  segmented: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    padding: 2,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)'
  },
  segmentBtn: {
    border: 'none',
    borderRadius: 'var(--border-radius-sm)',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontSize: 11,
    fontWeight: 600,
    padding: '5px 9px',
    fontFamily: 'inherit'
  },
  segmentBtnActive: {
    background: 'var(--color-accent)',
    color: '#fff',
    boxShadow: '0 1px 4px rgba(37,99,235,0.22)'
  },
  preview: {
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--color-background-secondary)',
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    maxHeight: 280,
    overflow: 'auto'
  },
  previewUser: {
    alignSelf: 'flex-end',
    maxWidth: '78%',
    borderRadius: '16px 16px 4px 16px',
    background: 'var(--color-accent)',
    color: 'white',
    padding: '8px 11px',
    fontSize: 'var(--chat-font-size)',
    lineHeight: 1.5
  },
  previewAssistant: {
    color: 'var(--color-text-primary)',
    fontSize: 'var(--chat-font-size)',
    lineHeight: 1.6
  },
  previewParagraph: { margin: 0 },
  previewList: {
    margin: '5px 0 0 18px',
    padding: 0
  },
  previewTool: {
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    overflow: 'hidden',
    background: 'var(--color-background-primary)'
  },
  previewToolHeader: {
    padding: '6px 10px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-secondary)',
    fontSize: 'var(--chat-fs-meta)',
    fontWeight: 500
  },
  previewSql: {
    margin: 0,
    padding: '8px 10px',
    color: 'var(--color-code-text)',
    background: 'var(--color-code-bg)',
    fontSize: 'var(--chat-fs-meta)',
    fontFamily: 'monospace',
    lineHeight: 1.55,
    whiteSpace: 'pre-wrap'
  },
  previewChart: {
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 'var(--border-radius-md)',
    overflow: 'hidden',
    background: 'var(--color-background-primary)'
  },
  previewChartHeader: {
    padding: '6px 10px',
    borderBottom: '0.5px solid var(--color-border-tertiary)',
    color: 'var(--color-text-secondary)',
    fontSize: 'var(--chat-fs-meta)',
    fontWeight: 500
  },
  previewChartPlot: {
    height: 'calc(var(--chat-chart-height) * 0.24)',
    minHeight: 52,
    maxHeight: 100,
    padding: '10px 12px',
    display: 'flex',
    alignItems: 'flex-end',
    gap: 8
  },
  previewChartBar: {
    flex: 1,
    minWidth: 10,
    borderRadius: '4px 4px 2px 2px',
    background: 'linear-gradient(180deg, #60a5fa, #2563eb)'
  },
  dialogActions: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
  dialogCancelBtn: {
    border: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    borderRadius: 'var(--border-radius-sm)',
    padding: '5px 11px',
    fontSize: 11,
    color: 'var(--color-text-secondary)',
    cursor: 'pointer'
  },
  dialogSaveBtn: {
    border: '0.5px solid #2563eb',
    background: '#2563eb',
    borderRadius: 'var(--border-radius-sm)',
    padding: '5px 12px',
    fontSize: 11,
    fontWeight: 600,
    color: '#fff',
    cursor: 'pointer'
  }
}
