import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { join, posix, resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '../../..')

// Follow actual imports (including TSX and CSS) without bundling third-party packages.
async function dependencies(entry, platform) {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    platform,
    format: 'esm',
    packages: 'external',
    loader: { '.webp': 'file' },
    bundle: true,
    metafile: true,
    outdir: 'dist',
    write: false,
  })
  return metafile.inputs
}

test('the renderer and standalone API only share runtime-neutral modules', async () => {
  for (const [entry, platform, scope] of [
    ['src/web/client/main.tsx', 'browser', 'src/web/client/'],
    ['src/web/client/features/capture/desktop.tsx', 'browser', 'src/web/client/features/capture/'],
    ['src/api/server.mjs', 'node', 'src/api/'],
  ]) {
    const graph = await dependencies(entry, platform)
    for (const [file, { imports }] of Object.entries(graph)) {
      const shared = file.startsWith('src/shared/')
      assert.ok(shared || file.startsWith(scope), `${entry} includes ${file}`)
      for (const { path, external } of imports) {
        if (shared && !external) assert.ok(path.startsWith('src/shared/'), `${file} imports ${path}`)
        if (shared || platform === 'browser') {
          assert.ok(!isBuiltin(path) && path !== 'electron', `${file} imports ${path}`)
        }
      }
    }
  }
})

test('the Electron file list covers the main process and embedded SQLite service', async () => {
  const { main, build: config } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const graph = await dependencies(main, 'node')
  const required = new Set([main])
  for (const file of required) {
    for (const { path, kind, external } of graph[file].imports) {
      // Only the standalone API opts into the dynamically loaded PostgreSQL adapter.
      if (external || (kind === 'dynamic-import' && path.startsWith('src/api/postgres/'))) continue
      required.add(path)
    }
  }
  required.add(config.win.icon)
  required.add('src/desktop/preload/bridge.cjs')
  for (const file of required) {
    assert.ok(existsSync(join(root, file)), `Missing desktop input: ${file}`)
    const included = config.files.some((pattern) => !pattern.startsWith('!') && posix.matchesGlob(file, pattern))
    const excluded = config.files.some((pattern) => pattern.startsWith('!') && posix.matchesGlob(file, pattern.slice(1)))
    assert.ok(included && !excluded, `Not packaged: ${file}`)
  }
})
