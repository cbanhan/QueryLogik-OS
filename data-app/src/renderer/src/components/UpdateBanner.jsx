import { useEffect, useState } from 'react'

const DISMISSED_UPDATE_VERSION_KEY = 'querylogik-dismissed-update-version'
const UPDATE_VERIFY_FAILED_TITLE = "Update couldn't be verified."
const UPDATE_VERIFY_FAILED_MESSAGE = "QueryLogik couldn't confirm the downloaded update is the expected file. This can happen if the update is still syncing across our servers. Please try again in a few minutes."

function shouldShowBanner(status) {
  return status === 'available' || status === 'downloading' || status === 'download-failed' || status === 'ready'
}

function getUpdateVersionKey(status) {
  return status?.latestVersion || status?.currentVersion || ''
}

function wasDismissed(status) {
  const versionKey = getUpdateVersionKey(status)
  return Boolean(versionKey && window.localStorage.getItem(DISMISSED_UPDATE_VERSION_KEY) === versionKey)
}

export default function UpdateBanner({ bottomOffset = 24 }) {
  const [updateStatus, setUpdateStatus] = useState({ status: 'idle' })
  const [dismissedVersion, setDismissedVersion] = useState(() => window.localStorage.getItem(DISMISSED_UPDATE_VERSION_KEY) || '')

  useEffect(() => {
    let mounted = true
    window.api.getUpdateStatus().then(status => {
      if (mounted) setUpdateStatus(status || { status: 'idle' })
    })
    const unsubscribe = window.api.onUpdateStatus(status => {
      setUpdateStatus(status || { status: 'idle' })
    })
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const versionKey = getUpdateVersionKey(updateStatus)
  const dismissed = Boolean(versionKey && dismissedVersion === versionKey) || wasDismissed(updateStatus)

  if (updateStatus.canCheckForUpdates === false || dismissed || !shouldShowBanner(updateStatus.status)) return null

  const isDownloading = updateStatus.status === 'downloading'
  const isReady = updateStatus.status === 'ready'
  const isFailed = updateStatus.status === 'download-failed'
  const isDevPreview = updateStatus.isPackaged === false

  async function handleInstall() {
    if (isDevPreview) return
    if (versionKey) {
      window.localStorage.removeItem(DISMISSED_UPDATE_VERSION_KEY)
      setDismissedVersion('')
    }
    setUpdateStatus(prev => ({ ...prev, status: 'downloading', error: null }))
    const result = await window.api.installUpdate()
    if (result?.ok === false) {
      setUpdateStatus(prev => ({
        ...prev,
        status: 'download-failed',
        error: result.error || 'Update download failed.'
      }))
    }
  }

  return (
    <div style={{ ...styles.banner, bottom: bottomOffset }} role="status" aria-live="polite" className="titlebar-no-drag">
      <div style={styles.header}>{isFailed ? UPDATE_VERIFY_FAILED_TITLE : 'Update available'}</div>
      <div style={styles.body}>
        {isDownloading && 'Downloading the latest QueryLogik update. The app will restart when it is ready.'}
        {isReady && 'Update downloaded. Restarting QueryLogik now.'}
        {isFailed && UPDATE_VERIFY_FAILED_MESSAGE}
        {isDevPreview && !isDownloading && !isReady && !isFailed && 'Development preview only. Update installation is disabled in dev mode.'}
        {!isDevPreview && !isDownloading && !isReady && !isFailed && (
          updateStatus.latestVersion
            ? `QueryLogik ${updateStatus.latestVersion} is ready to install.`
            : 'A new QueryLogik update is ready to install.'
        )}
      </div>
      <div style={styles.actions}>
        {!isDownloading && !isReady && (
          <button
            type="button"
            style={styles.secondaryBtn}
            onClick={() => {
              if (versionKey) {
                window.localStorage.setItem(DISMISSED_UPDATE_VERSION_KEY, versionKey)
                setDismissedVersion(versionKey)
              }
            }}
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          style={{ ...styles.primaryBtn, ...((isDownloading || isReady || isDevPreview) ? styles.primaryBtnDisabled : {}) }}
          onClick={handleInstall}
          disabled={isDownloading || isReady || isDevPreview}
        >
          {isDevPreview ? 'Disabled in Dev' : isDownloading ? 'Downloading...' : isFailed ? 'Try Again' : 'Update and Restart'}
        </button>
      </div>
    </div>
  )
}

const styles = {
  banner: {
    position: 'fixed',
    right: 24,
    width: 340,
    maxWidth: 'calc(100vw - 48px)',
    zIndex: 900,
    padding: '14px',
    borderRadius: 10,
    border: '1px solid var(--color-accent-border)',
    background: 'var(--color-background-primary)',
    color: 'var(--color-text-primary)',
    boxShadow: 'var(--shadow-float)'
  },
  header: {
    fontSize: 13,
    fontWeight: 700,
    color: 'var(--color-text-primary)',
    marginBottom: 5
  },
  body: {
    fontSize: 12,
    lineHeight: 1.45,
    color: 'var(--color-text-secondary)',
    marginBottom: 12
  },
  actions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8
  },
  secondaryBtn: {
    border: '1px solid var(--color-border-tertiary)',
    borderRadius: 7,
    background: 'var(--color-background-secondary)',
    color: 'var(--color-text-secondary)',
    fontSize: 12,
    fontWeight: 600,
    padding: '7px 10px',
    cursor: 'pointer'
  },
  primaryBtn: {
    border: '1px solid var(--color-accent)',
    borderRadius: 7,
    background: 'var(--color-accent)',
    color: '#fff',
    fontSize: 12,
    fontWeight: 700,
    padding: '7px 11px',
    cursor: 'pointer'
  },
  primaryBtnDisabled: {
    opacity: 0.55,
    cursor: 'not-allowed'
  }
}
