import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

// Keep the existing single-file server distribution and signed update layout.
// esbuild injects the assets only into entry points which use sibTurnImage.
const out = resolve('release/turn')
mkdirSync(out, { recursive: true })
const images = {}
for (const target of ['windows-amd64', 'linux-amd64', 'linux-arm64']) {
  const [GOOS, GOARCH] = target.split('-')
  const file = join(out, target)
  console.log('Building TURN agent: ' + target)
  execFileSync('go', ['build', '-mod=readonly', '-buildvcs=false', '-trimpath', '-ldflags=-s -w', '-o', file, '.'], {
    cwd: resolve('src/turn'), stdio: 'inherit', windowsHide: true, env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: '0' },
  })
  images[target] = gzipSync(readFileSync(file)).toString('base64')
}
writeFileSync(join(out, 'assets.mjs'), [
  "import { gunzipSync } from 'node:zlib'",
  'const images = ' + JSON.stringify(images),
  "export function sibTurnImage(target) { return gunzipSync(Buffer.from(images[target], 'base64')) }",
].join('\n'))
