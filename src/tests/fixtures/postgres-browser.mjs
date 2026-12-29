import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { temporaryCluster } from './postgres-cluster.mjs'

if (!process.env.SIB_TEST_PG_BIN) throw Error('请将 SIB_TEST_PG_BIN 指向本机 PostgreSQL 工具目录')

// The cluster must outlive both Playwright web servers, including on a failed assertion.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
const cleanup = []
try {
  const { url } = await temporaryCluster({ after: (stop) => cleanup.push(stop) })
  const env = { ...process.env, SIB_TEAM_POSTGRES_URL: url }
  for (const name of ['SIB_FEISHU_BOTS', 'SIB_SETUP_KEY', 'SIB_ATTACHMENT_ROOT', 'SIB_SECURE_COOKIE']) {
    delete env[name]
  }
  const child = spawn(process.execPath, [
    cli, 'test', '--config=src/tests/playwright.split.config.ts', '--output=src/tests/.results/postgres',
    ...process.argv.slice(2),
  ], { cwd: root, env, stdio: 'inherit', windowsHide: true })
  process.exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })
} finally {
  for (const stop of cleanup) await stop()
}
