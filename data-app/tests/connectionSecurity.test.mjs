import assert from 'node:assert/strict'
import test from 'node:test'
import { encryptSecret, migratePlaintextSecrets } from '../src/main/credentialStorage.mjs'
import { connectionUrlFields, connectionTls, mysqlTlsOptions } from '../src/shared/connectionSecurity.mjs'
import { normalizeConnectionProfile } from '../src/main/connectionProfiles.mjs'

const storage = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from('protected-' + value) }

test('an unavailable keychain never produces plaintext credentials on save', () => {
  for (const provider of [
    { isEncryptionAvailable: () => false },
    { ...storage, getSelectedStorageBackend: () => 'basic_text' },
    { ...storage, encryptString: () => { throw new Error('Locked') } }
  ]) {
    assert.throws(() => encryptSecret(provider, 'synthetic'))
    const store = { apiKey: 'existing', savedConnections: [{ password: 'existing' }] }
    assert.equal(migratePlaintextSecrets(store, provider), false)
    assert.equal(store.apiKey, 'existing')
    assert.equal(store.savedConnections[0].password, 'existing')
  }
})

test('legacy credentials migrate once and existing ciphertext is preserved', () => {
  const data = { apiKey: 'example-key', savedConnections: [
    { password: 'example-password' }, { passwordEncrypted: 'already-protected' }, { type: 'sqlite' }
  ] }
  assert.ok(migratePlaintextSecrets(data, storage))
  assert.equal(data.apiKey, undefined)
  assert.equal(data.savedConnections[0].password, undefined)
  assert.equal(data.apiKeyEncrypted, encryptSecret(storage, 'example-key'))
  assert.equal(data.savedConnections[0].passwordEncrypted, encryptSecret(storage, 'example-password'))
  assert.equal(data.savedConnections[1].passwordEncrypted, 'already-protected')
  assert.equal(migratePlaintextSecrets(data, storage), false)
})

test('query credentials are separated from stored URLs and profiles without losing connection options', () => {
  const raw = 'postgresql://db.example/test?user=reader&password=p%40ss&sslmode=verify-full&token=drop#fragment'
  const fields = connectionUrlFields(raw)
  assert.deepEqual(fields, { user: 'reader', password: 'p@ss', connectionString: 'postgresql://db.example/test?sslmode=verify-full' })
  const result = normalizeConnectionProfile({ type: 'postgres', host: 'db.example', port: '5432', connectionString: raw })
  assert.equal(result.password, fields.password)
  assert.equal(result.connectionString, fields.connectionString)
  assert.equal(connectionUrlFields('redis://u:p%23x@localhost/0').password, 'p#x')
})

test('MySQL honors verification modes and checks host identity as well as certificate trust', () => {
  for (const mode of ['verify-ca', 'verify-full', 'VERIFY_IDENTITY', 'VERIFY_CA', 'required', 'require']) {
    const tls = connectionTls(new URL('mysql://localhost/db?sslmode=' + mode), 'mysql')
    assert.deepEqual(mysqlTlsOptions(tls), { rejectUnauthorized: true, verifyIdentity: true })
  }
  assert.deepEqual(mysqlTlsOptions({ ssl: false, sslVerify: false, connectionString: 'mysql://localhost/db?sslmode=verify-full' }),
    { rejectUnauthorized: true, verifyIdentity: true })
  assert.equal(mysqlTlsOptions({ ssl: false }), false)
  assert.deepEqual(mysqlTlsOptions({ ssl: true, sslVerify: false }), { rejectUnauthorized: false, verifyIdentity: false })
})

test('connection strings preserve protocol-specific TLS settings', () => {
  assert.equal(connectionTls(new URL('redis://localhost'), 'redis').ssl, false)
  assert.equal(connectionTls(new URL('rediss://localhost'), 'redis').ssl, true)
  assert.equal(connectionTls(new URL('postgres://localhost?sslmode=disable'), 'postgres').ssl, false)
  assert.equal(connectionTls(new URL('postgres://localhost'), 'postgres').sslVerify, true)
  assert.equal(connectionTls(new URL('redshift://db.example'), 'redshift').ssl, true)
})
