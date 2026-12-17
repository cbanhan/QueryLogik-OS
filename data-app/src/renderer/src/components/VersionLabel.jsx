import { useEffect, useState } from 'react'

const DISMISSED_UPDATE_VERSION_KEY = 'querylogik-dismissed-update-version'

export default function VersionLabel() {
  const [version, setVersion] = useState('')
  const [canCheck, setCanCheck] = useState(false)
  const [checkLabel, setCheckLabel] = useState('check for updates')
  const [openFailed, setOpenFailed] = useState(false)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let mounted = true
    window.api.getUpdateStatus().then(status => {
      if (mounted && status?.currentVersion) {
        setVersion(status.currentVersion)
        setCanCheck(status.canCheckForUpdates === true)
      }
    })
    return () => {
      mounted = false
    }
  }, [])

  async function handleCheckForUpdates() {
    if (checking || !canCheck) return
    setChecking(true)
    setCheckLabel('checking...')
    try {
      window.localStorage.removeItem(DISMISSED_UPDATE_VERSION_KEY)
      const result = await window.api.checkForUpdates()
      if (result?.status === 'up-to-date') {
        setCheckLabel('up to date')
        window.setTimeout(() => setCheckLabel('check for updates'), 1800)
      } else if (result?.status === 'check-failed') {
        setCheckLabel('check failed')
        window.setTimeout(() => setCheckLabel('check for updates'), 2200)
      } else {
        setCheckLabel('check for updates')
      }
    } catch {
      setCheckLabel('check failed')
      window.setTimeout(() => setCheckLabel('check for updates'), 2200)
    } finally {
      setChecking(false)
    }
  }

  if (!version) return null

  return (
    <div style={styles.wrap} aria-label={`QueryLogik version ${version}`}>
      <div style={styles.row}>
        <span style={styles.label}>v{version}</span>
        {canCheck ? <button
          type="button"
          style={{ ...styles.link, ...(checking ? styles.linkDisabled : {}) }}
          onClick={handleCheckForUpdates}
          disabled={checking}
        >
          {checkLabel}
        </button> : <span title="Get the latest source from github.com/cbanhan/QueryLogik-OS and rebuild.">Community · manual updates</span>}
      </div>
      <a
        href="https://querylogik.com/changelog"
        style={styles.link}
        onClick={event => {
          event.preventDefault()
          setOpenFailed(false)
          window.api.openChangelog().catch(() => setOpenFailed(true))
        }}
      >
        View Change Log
      </a>
      {openFailed && <span role="alert">Could not open your browser.</span>}
    </div>
  )
}

const styles = {
  wrap: {
    marginTop: 'auto',
    paddingTop: 16,
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 8,
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontWeight: 500,
    letterSpacing: 0.2,
    userSelect: 'none'
  },
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px 8px'
  },
  label: {
    pointerEvents: 'none'
  },
  link: {
    border: 'none',
    background: 'none',
    padding: 0,
    color: 'var(--color-accent)',
    fontSize: 11,
    fontWeight: 500,
    fontFamily: 'inherit',
    textDecoration: 'underline',
    cursor: 'pointer'
  },
  linkDisabled: {
    cursor: 'default',
    opacity: 0.7
  }
}
