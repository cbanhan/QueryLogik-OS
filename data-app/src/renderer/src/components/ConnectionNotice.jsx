import { useEffect, useRef, useState } from 'react'

export default function ConnectionNotice({ message, onDismiss }) {
  const [visible, setVisible] = useState(true)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(false)
      dismissRef.current?.()
    }, 5000)
    return () => clearTimeout(timer)
  }, [])

  if (!visible) return null
  return (
    <aside className="titlebar-no-drag" aria-label="Connection notice" style={styles.notice}>
      <p role="status" style={styles.message}>{message}</p>
      <button type="button" aria-label="Dismiss connection notice" style={styles.close} onClick={() => {
        setVisible(false)
        onDismiss?.()
      }}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="m4 4 8 8M12 4l-8 8" strokeLinecap="round" />
        </svg>
      </button>
    </aside>
  )
}

const styles = {
  notice: { position: 'fixed', left: 24, bottom: 24, zIndex: 1900, width: 320, maxWidth: 'calc(100vw - 48px)', boxSizing: 'border-box', padding: '14px 16px', display: 'flex', alignItems: 'flex-start', gap: 12, borderRadius: 12, border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', boxShadow: 'var(--shadow-float)' },
  message: { margin: 0, flex: 1, fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)' },
  close: { padding: 3, display: 'flex', flexShrink: 0, border: 'none', background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer' }
}
