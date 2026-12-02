// Virtual fixture: never written to the user's saved connections or context files.
export function getDevConnectionProfile({ isPackaged, nodeEnv }) {
  if (isPackaged || nodeEnv !== 'development') return null
  return {
    connection: {
      id: '__querylogik_dev_profile__',
      type: 'postgres',
      name: 'Demo PostgreSQL (Dev only)',
      host: 'demo-postgres.invalid',
      port: '5432',
      database: 'demo_analytics',
      user: 'demo_reader',
      password: 'demo-password-not-a-real-credential',
      ssl: false,
      sslVerify: false,
      connectionStringMode: false,
      connectionString: '',
      devMock: true
    },
    rules: '# Demo Data Rules\n\nAll data in this profile is fictional.\nReport monetary values in USD.\nUse created_at for monthly reporting.\n',
    commands: [
      { name: 'monthly-summary', description: 'Summarize a fictional month', prompt: 'Summarize activity for the most recent complete month. Apply the Data Rules.' },
      { name: 'check-data', description: 'Check fictional data quality', prompt: 'Check for missing values and duplicate identifiers. Summarize any issues.' }
    ]
  }
}
