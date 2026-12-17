// Plaintext belongs only in memory and explicitly downloaded connection profiles.
export function encryptSecret(storage, value) {
  if (!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.() === 'basic_text') {
    throw new Error('Secure storage is unavailable. Unlock your keychain before saving credentials.')
  }
  return storage.encryptString(value).toString('base64')
}

// Upgrade legacy plaintext only after encryption succeeds. Do not discard
// credentials when a keychain is locked during startup.
export function hasPlaintextSecrets(data) {
  return Boolean(data.apiKey || data.savedConnections?.some(conn => conn?.password))
}

export function migratePlaintextSecrets(data, storage) {
  let changed = false
  function migrate(record, key) {
    if (!record?.[key]) return
    const encrypted = key + 'Encrypted'
    if (!record[encrypted]) {
      try {
        record[encrypted] = encryptSecret(storage, record[key])
      } catch {
        return
      }
    }
    delete record[key]
    changed = true
  }
  migrate(data, 'apiKey')
  for (const conn of data.savedConnections || []) migrate(conn, 'password')
  return changed
}
