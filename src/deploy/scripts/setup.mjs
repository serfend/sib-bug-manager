import { readFileSync } from 'node:fs'

// Keep the bootstrap secret out of the build context and Compose environment.
const key = readFileSync(process.env.SIB_SETUP_FILE || '/run/secrets/setup_key', 'utf8').trim()
if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('Expected 32 bytes of hex in setup_key')
process.env.SIB_SETUP_KEY = key
if (process.env.SIB_TEAM_POSTGRES_FILE !== undefined) {
  const url = readFileSync(process.env.SIB_TEAM_POSTGRES_FILE, 'utf8').trim()
  if (!url) throw new Error('Expected a PostgreSQL connection URL in team_postgres_url')
  process.env.SIB_TEAM_POSTGRES_URL = url
}
process.umask(0o077)
