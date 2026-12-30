import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { buildSync } from 'esbuild'
import {
  digest, incompatibilities, magic, readWebPackage, routeDependencies, routePackages, validVersion, webFile,
} from '../api/hot-package.mjs'

export const hotPackageName = version => 'SibTrack-HotUpdate-' + version + '.sibhot'

// Check the previous local server build, not the newly rebuilt dist or a live installation.
export function reportHotUpgrade(previous, version, output) {
  const label = `本地服务端发布包 v${previous} → v${version}`
  try {
    if (!validVersion(previous)) throw Error()
    const file = join('release', 'SibTrack-Server-' + previous, 'dist/version.json')
    const base = JSON.parse(readFileSync(file, 'utf8'))
    if (base.format !== 1 || base.version !== previous || !base.publicKey) throw Error()
    const next = readWebPackage(readFileSync(join(output, hotPackageName(version))), base.publicKey)
    if (next.version !== version) throw Error()
    const reasons = incompatibilities(next, base, previous)
    if (reasons.length) console.warn(`${label} 无法热更新。${reasons.join(' ')}`)
    else console.log(`${label} 可热更新（${next.api === base.api ? '网页' : '网页和业务 API'}），实际应用前仍需在目标服务上检查。`)
  } catch (error) {
    if (error.message.startsWith('签名')) console.warn(`${label} 无法热更新。${error.message}`)
    else console.warn(`${label} 未能验证热更新兼容性，请核对旧版发布清单，或使用完整版本。`)
  }
}

function signingKey() {
  const path = process.env.SIB_HOT_SIGNING_KEY || '.data/release-ed25519.pem'
  if (!process.env.SIB_HOT_SIGNING_KEY && !existsSync(path)) {
    mkdirSync('.data', { recursive: true, mode: 0o700 })
    const { privateKey } = generateKeyPairSync('ed25519')
    writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
    console.log('已创建热更新签名私钥，请离线备份，切勿随包发布：' + resolve(path))
  }
  const key = createPrivateKey(readFileSync(path))
  if (key.asymmetricKeyType !== 'ed25519') throw Error('热更新签名需要 Ed25519 私钥。')
  return key
}

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true }).map(entry => {
    if (entry.isDirectory()) return
    if (!entry.isFile()) throw Error('发布目录不支持符号链接：' + entry.name)
    return relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/')
  }).filter(Boolean).sort()
}

// Fingerprint non-replaceable code, not the release number or the React bundle.
const src = join(import.meta.dirname, '..')
function fingerprint(dirs, files, dependencies, replaced = new Set()) {
  const hash = createHash('sha256').update(JSON.stringify(dependencies))
  for (const dir of dirs) {
    for (const name of filesIn(join(src, dir))) files.push(dir + '/' + name)
  }
  for (const name of files) {
    if (replaced.has(name)) continue
    const bytes = readFileSync(join(src, name))
    hash.update(name + '\0').update(/\.(?:mjs|cjs|ts|js)$/.test(name)
      ? bytes.toString().replaceAll('\r\n', '\n') : bytes).update('\0')
  }
  return hash.digest('hex')
}

export function prepareHotPackage(stage, version, { dist = 'dist', key = signingKey() } = {}) {
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' })
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
  const bundle = buildSync({
    absWorkingDir: src, entryPoints: ['api/http/workspace-routes.mjs'], platform: 'node', target: 'node22',
    format: 'cjs', packages: 'external', bundle: true, minify: true, write: false, metafile: true,
  })
  const routes = bundle.outputFiles[0].text
  for (const { path } of Object.values(bundle.metafile.outputs)[0].imports) {
    if (!routeDependencies.has(path)) throw Error('请核对业务 API 的宿主依赖：' + path)
  }
  // Only bundled business handlers are replaceable. Never exclude the entire HTTP tree.
  const replaced = new Set(Object.keys(bundle.metafile.inputs).filter(name =>
    name.startsWith('api/http/') && !['api/http/accounts.mjs', 'api/http/event-streams.mjs'].includes(name)))
  const serverPackages = [...routePackages, 'pg', 'yauzl']
  const metadata = {
    format: 1, version, api: digest(routes),
    server: fingerprint(['api', 'shared', 'deploy/server'], ['web/host.mjs', 'web/packaged.mjs'],
      [pkg.engines, ...serverPackages.map(name => lock['node_modules/' + name]?.version)], replaced),
    desktop: fingerprint(['desktop', 'web/client/features/capture'], ['web/capture.html'],
      [pkg.main, pkg.build, lock['node_modules/electron']?.version]),
  }
  // The capture window only loads the installed copy, never a hot or remote entry.
  const files = filesIn(dist).filter(name => !['config.js', 'version.json', 'capture.html'].includes(name)).map(name => {
    if (!webFile(name)) throw Error('请核对不支持热更新的网页文件：' + name)
    return [name, readFileSync(join(dist, name), 'base64')]
  })
  writeFileSync(join(dist, 'version.json'), JSON.stringify({ ...metadata, publicKey }) + '\n')
  // The installers contain version.json. Sign their final bytes only after both builds finish.
  return (paths = {}) => {
    const installers = {}
    for (const [kind, path] of Object.entries(paths)) {
      const bytes = readFileSync(path)
      installers[kind] = { size: bytes.length, sha256: digest(bytes) }
      if (kind === 'server') installers[kind].managed = 1
    }
    const payload = gzipSync(JSON.stringify({ ...metadata, routes, files, installers }))
    const bytes = Buffer.concat([magic, sign(null, payload, key), payload])
    readWebPackage(bytes, publicKey)
    const artifact = hotPackageName(version)
    writeFileSync(join(stage, artifact), bytes, { flag: 'wx' })
    return artifact
  }
}

export function buildHotPackage(stage, version, options) {
  return prepareHotPackage(stage, version, options)()
}
