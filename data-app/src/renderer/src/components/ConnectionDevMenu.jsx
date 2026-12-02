import { lazy, Suspense, useEffect, useRef, useState } from 'react'

const ChartGallery = lazy(() => import('./ChartGallery'))

export default function ConnectionDevMenu({ onPreviewNotice, onError }) {
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const menuRef = useRef(null)
  useEffect(() => {
    let mounted = true
    window.api.getUpdateStatus().then(status => {
      if (mounted) setEnabled(status?.isPackaged === false)
    }).catch(() => {})
    return () => { mounted = false }
  }, [])
  useEffect(() => {
    const close = event => {
      if (event.key === 'Escape' || (event.type === 'pointerdown' && !menuRef.current?.contains(event.target))) {
        menuRef.current?.removeAttribute('open')
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [])
  if (!enabled) return null
  const run = action => {
    menuRef.current?.removeAttribute('open')
    action()
  }
  return (
    <>
    <details ref={menuRef} style={{ position: 'relative', marginBottom: 12 }} className="titlebar-no-drag">
      <summary style={styles.trigger} aria-label="Developer menu">dev</summary>
      <div style={styles.menu}>
        <button type="button" style={styles.item} onClick={() => run(() => setGalleryOpen(true))}>Preview chart gallery</button>
        <button type="button" style={styles.item} onClick={() => run(onPreviewNotice)}>Preview disconnection notice</button>
        <button type="button" style={styles.item} onClick={() => run(() => window.api.previewUpdateBanner?.())}>Preview update available banner</button>
        <button type="button" style={styles.item} onClick={() => run(() => onError?.({ code: 'DEV_EXAMPLE_ERROR', message: 'Example development error for testing the error toast.' }))}>Preview error toast</button>
      </div>
    </details>
    {galleryOpen && <Suspense fallback={null}><ChartGallery onClose={() => setGalleryOpen(false)} /></Suspense>}
    </>
  )
}

const styles = {
  trigger: { display: 'inline-block', cursor: 'pointer', fontSize: 11, padding: '4px 9px', borderRadius: 6, border: '1px solid var(--color-border-secondary)', color: 'var(--color-text-secondary)', background: 'var(--color-background-secondary)' },
  menu: { position: 'absolute', top: 'calc(100% + 6px)', left: 0, width: 240, zIndex: 100, padding: 5, borderRadius: 8, border: '1px solid var(--color-border-secondary)', background: 'var(--color-background-primary)', boxShadow: 'var(--shadow-float)' },
  item: { display: 'block', width: '100%', textAlign: 'left', padding: '9px 10px', border: 'none', borderRadius: 4, background: 'transparent', color: 'var(--color-text-primary)', fontSize: 12, cursor: 'pointer' }
}
