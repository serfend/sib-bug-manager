import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFile, fork } from 'node:child_process'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('standalone backend and offline CLI include the PG driver, reject failures without SQLite', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const env = {
    ...process.env, SIB_TEAM_POSTGRES_URL: url, SIB_SETUP_KEY: '',
    HOST: '127.0.0.1', PORT: '0', SIB_DB: join(root, 'unused.sqlite'), SIB_CORS_ORIGINS: '',
  }
  delete env.SIB_ATTACHMENT_ROOT
  delete env.NODE_PATH
  await build({
    absWorkingDir: join(import.meta.dirname, '../../..'),
    entryPoints: { server: 'src/api/server.mjs', postgres: 'src/api/postgres/cli.mjs' },
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outExtension: { '.js': '.cjs' }, outdir: root,
  })
  const run = (args, config) => promisify(execFile)(process.execPath, args, {
    windowsHide: true, cwd: root, env: config, timeout: 10000,
  })
  for (const value of ['', url.replace(/:[^:]+@/, ':incorrect@')]) {
    await assert.rejects(run(['server.cjs'], { ...env, SIB_TEAM_POSTGRES_URL: value }),
      (err) => err.code === 1 && /PostgreSQL/.test(err.stderr) && !/incorrect|postgresql:\/\//i.test(err.stderr))
  }
  assert.match((await run(['postgres.cjs', 'init'], env)).stdout, /就绪/)
  const child = fork(join(root, 'server.cjs'), [], { cwd: root, env, silent: true })
  const exit = once(child, 'exit')
  try {
    const [line] = await Promise.race([
      once(child.stdout, 'data'),
      exit.then(() => { throw Error('发布包未能启动') }),
    ])
    const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(origin)
    const res = await fetch(origin + '/team/api/auth/status')
    assert.equal((await res.json()).initialized, false)
    assert.equal((await fetch(origin + '/api/workspace')).status, 401)
    assert.equal(existsSync(env.SIB_DB + '.team'), false)
    assert.equal(existsSync(env.SIB_DB), false)
  } finally {
    child.kill()
    await exit
  }
})
