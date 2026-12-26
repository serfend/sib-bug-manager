import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const isolated = {
  skip: !process.env.SIB_TEST_PG_BIN && '需要指定临时集群的 SIB_TEST_PG_BIN',
}

export async function temporaryCluster(t) {
  const root = await mkdtemp(join(tmpdir(), 'sibtrack-postgres-'))
  const dir = join(root, 'data')
  const password = randomBytes(24).toString('hex')
  const bin = process.env.SIB_TEST_PG_BIN
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))

  function run(name, args) {
    const exe = join(bin, name + (process.platform === 'win32' ? '.exe' : ''))
    return new Promise((resolve, reject) => {
      // A PostgreSQL child can inherit the parent's output pipes on Windows.
      spawn(exe, ['-D', dir, ...args], { windowsHide: true, stdio: 'ignore' })
        .once('error', reject)
        .once('exit', (code) => code === 0 ? resolve() : reject(Error(name + ' failed: ' + code)))
    })
  }
  const file = join(root, 'pw')
  try {
    await writeFile(file, password, { mode: 0o600 })
    await run('initdb', ['--no-sync', '-E', 'UTF8', '--locale=C', '-U', 'sibtest',
      '-A', 'scram-sha-256', '--pwfile=' + file])
  } finally {
    await rm(file, { force: true })
  }
  await run('pg_ctl', ['-w', '-l', join(root, 'postgres.log'), '-o',
    '-F -h 127.0.0.1 -p ' + port + ' -c unix_socket_directories=', 'start'])
  t.after(async () => {
    await run('pg_ctl', ['-w', '-m', 'fast', 'stop'])
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return { root, url: 'postgresql://sibtest:' + password + '@127.0.0.1:' + port + '/postgres' }
}
