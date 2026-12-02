export default function ReportStrip({ reports, pins, selectedReportId, onOpen, onDelete, onOpenPin, onDeletePin }) {
  if ((!reports || reports.length === 0) && (!pins || pins.length === 0)) return null

  return (
    <div style={styles.strip}>
      <div style={styles.label}>Pinned</div>
      <div style={styles.tabs}>
        {(reports || []).map(report => {
          const active = report.id === selectedReportId
          return (
            <button
              key={report.id}
              type="button"
              style={{ ...styles.tab, ...(active ? styles.tabActive : {}) }}
              onClick={() => onOpen(report.id)}
              title={report.title}
            >
              <span style={styles.title}>{report.title || 'Untitled report'}</span>
              <span style={styles.version}>v{report.version || 1}</span>
              <span
                style={styles.close}
                onClick={event => {
                  event.stopPropagation()
                  onDelete(report)
                }}
                title="Delete report"
                aria-label="Delete report"
              >
                ×
              </span>
            </button>
          )
        })}
        {(pins || []).map(pin => (
          <button
            key={pin.id}
            type="button"
            style={styles.tab}
            onClick={() => onOpenPin(pin)}
            title={`${pin.label}${pin.detail ? ` · ${pin.detail}` : ''}`}
          >
            <span style={styles.kindIcon} aria-hidden="true">
              {pin.kind === 'chart' ? '▥' : '▦'}
            </span>
            <span style={styles.title}>{pin.label || (pin.kind === 'chart' ? 'Chart' : 'Table result')}</span>
            <span
              style={styles.close}
              onClick={event => {
                event.stopPropagation()
                onDeletePin(pin)
              }}
              title="Unpin result"
              aria-label="Unpin result"
            >
              ×
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

const styles = {
  strip: {
    minHeight: 38,
    borderTop: '0.5px solid var(--color-border-tertiary)',
    background: 'var(--color-background-secondary)',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 12px',
    flexShrink: 0
  },
  label: {
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--color-text-tertiary)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    flexShrink: 0
  },
  tabs: {
    minWidth: 0,
    flex: 1,
    display: 'flex',
    gap: 6,
    overflowX: 'auto',
    overflowY: 'hidden'
  },
  tab: {
    height: 26,
    maxWidth: 220,
    border: '0.5px solid var(--color-border-tertiary)',
    borderRadius: 7,
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-secondary)',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '0 7px 0 9px',
    fontFamily: 'inherit',
    cursor: 'pointer',
    flexShrink: 0
  },
  tabActive: {
    borderColor: 'var(--color-accent-border)',
    background: 'var(--color-accent-light)',
    color: 'var(--color-text-primary)'
  },
  title: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 12,
    fontWeight: 600
  },
  version: {
    fontSize: 10,
    color: 'var(--color-text-tertiary)',
    flexShrink: 0
  },
  kindIcon: {
    color: 'var(--color-accent)',
    fontSize: 12,
    flexShrink: 0
  },
  close: {
    width: 15,
    height: 15,
    borderRadius: 5,
    color: 'var(--color-text-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 14,
    lineHeight: '14px',
    flexShrink: 0
  }
}
