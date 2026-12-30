import { createPublicKey, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { check } from './workspace/workspace-rules.mjs'
import { incompatibilities, maxUpload, readWebPackage, validDigest, validVersion } from './hot-package.mjs'

// This lives in the host, not in the replaceable bundle. It survives a broken JS entry point.
const recovery = `<div style="font:15px/1.7 system-ui;color:#34445e;text-align:center;margin:20vh auto;padding:24px">
  <strong>SibTrack · 正在打开工作空间</strong><br>
  如果页面一直没有响应，<a style="color:#2456cd" href="/team?recovery=1">使用内置版本打开</a>。
</div>`

export function openUpdates(dist, storage, deployment = 'server') {
  let base, html
  try {
    base = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
    if (base.format !== 1 || !validVersion(base.version) || createPublicKey(base.publicKey).asymmetricKeyType !== 'ed25519' ||
        ![base.desktop, base.server].every(validDigest) || (base.api !== undefined && !validDigest(base.api))) return
    html = readFileSync(join(dist, 'index.html'), 'utf8')
  } catch {
    return // Development builds and legacy releases have no pinned publisher.
  }
  const file = join(storage, 'active.sibhot')
  let active, previous, pending, warning, prepareRoutes, installer, installing = false
  const candidates = new Map()
  const version = () => active?.version ?? base.version
  const api = () => active?.api ?? base.api
  const status = () => ({ enabled: true, version: version(), base: base.version, warning,
    installation: installer?.result, manualReason: installer?.manualReason,
    deployment, apiEnabled: !!base.api && !!prepareRoutes, apiActive: api() !== base.api })
  try {
    const info = statSync(file, { throwIfNoEntry: false })
    if (info) {
      if (!info.isFile() || info.size > maxUpload) throw Error()
      const saved = readWebPackage(readFileSync(file), base.publicKey)
      if (!incompatibilities(saved, base, base.version).length) active = saved
      else warning = '上次的热更新与当前安装版本不匹配，已使用内置页面。'
    }
  } catch {
    warning = '上次的热更新无法通过校验，已恢复内置页面。请重新检查更新包。'
  }

  function bindRoutes(prepare) {
    prepareRoutes = prepare
    if (active && active.api !== base.api) {
      try {
        active.router = prepareRoutes(active.routes)
      } catch {
        active = undefined
        warning = '上次更新的业务接口无法加载，已恢复内置网页和接口。'
      }
    }
  }

  function inspect(bytes, session) {
    check(!installing, '正在完整更新，请稍后再试。', 409)
    let next
    try {
      next = readWebPackage(bytes, base.publicKey)
    } catch (error) {
      check(false, error.message.startsWith('签名') || error.message.startsWith('不是支持的')
        ? error.message : '更新包损坏或格式不兼容，请重新获取完整的热更新包。', 422)
    }
    const reasons = incompatibilities(next, base, version())
    if (!reasons.length && next.api !== base.api && !prepareRoutes)
      reasons.push('此服务不支持业务接口热更新，请使用完整发布包。')
    const token = reasons.length ? undefined : randomUUID()
    pending = token && { token, session, next, bytes, expires: Date.now() + 600000 }
    const archive = next.installers?.[deployment]
    let fullToken
    const supported = deployment === 'desktop' || (deployment === 'server' && archive?.managed === 1)
    if (installer?.stage && supported && archive &&
        archive.size > 0 && archive.size <= 512 * 1024 * 1024 &&
        next.version.localeCompare(version(), 'en', { numeric: true }) > 0) {
      // A folder scan can inspect other releases after selecting the best full package.
      fullToken = randomUUID()
      if (candidates.size >= 64) candidates.delete(candidates.keys().next().value)
      candidates.set(fullToken, { session, current: version(), target: next.version, archive,
        server: next.server, api: next.api, desktop: next.desktop, publicKey: base.publicKey,
        expires: Date.now() + 600000 })
    }
    return { ...status(), target: next.version, reasons, token, fullToken, apiChanged: next.api !== api(),
      serverChanged: next.server !== base.server, desktopChanged: next.desktop !== base.desktop,
      installers: next.installers }
  }

  async function install(stream, token, session, recheck) {
    check(!installing, '正在完整更新，请稍后再试。', 409)
    const candidate = candidates.get(token)
    const valid = () => check(candidate && candidate.session === session && candidate.current === version() &&
      candidate.expires > Date.now(), '检查结果已失效，请重新选择更新包。', 409)
    valid()
    installing = true
    try {
      const ready = await installer.stage(stream, candidate, async () => {
        await recheck()
        valid()
      }, () => { installing = false })
      candidates.clear()
      pending = undefined
      return ready
    } catch (error) {
      installing = false
      throw error
    }
  }

  function change({ token, current, restore }, session) {
    check(!installing, '正在完整更新，请稍后再试。', 409)
    check(current === version(), '网页版本已变化，请重新检查。', 409)
    if (restore === true) check(active, '当前已是内置版本。', 409)
    else check(pending && pending.token === token && pending.session === session && pending.expires > Date.now(),
      '检查结果已失效，请重新选择更新包。', 409)
    const next = restore === true ? undefined : pending.next
    if (next && next.api !== base.api) {
      try {
        next.router = next.api === api() ? active.router : prepareRoutes(next.routes)
      } catch {
        pending = undefined
        check(false, '业务接口加载失败，网页和接口均未切换。请使用完整发布包。', 422)
      }
    }
    // A single rename commits the exact verified bytes. Never overwrite installed assets.
    const temp = file + '.' + randomUUID()
    try {
      if (restore === true) rmSync(file, { force: true })
      else {
        mkdirSync(storage, { recursive: true, mode: 0o700 })
        writeFileSync(temp, pending.bytes, { flag: 'wx', mode: 0o600, flush: true })
        renameSync(temp, file)
      }
    } catch {
      try { rmSync(temp, { force: true }) } catch { /* an orphan is never loaded */ }
      check(false, '未能写入更新目录。请检查可用空间和写入权限，当前版本未变。', 503)
    }
    previous = active?.files
    active = next
    candidates.clear()
    pending = warning = undefined
    return status()
  }

  function serve(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path === '/version.json')
      return res.set('Cache-Control', 'no-store').json({
        version: version(), baseVersion: base.version, desktop: base.desktop, api: api(),
      })
    if (['/', '/team', '/team/', '/index.html'].includes(req.path)) {
      const useHot = active && req.query.recovery !== '1'
      const source = useHot ? active.files.get('/index.html').toString('utf8')
        .replace('<div id="root"></div>', '<div id="root">' + recovery + '</div>') : html
      const meta = '<meta name="sib-version" content="' + (useHot ? version() : base.version) +
        '"><meta name="sib-desktop" content="' + base.desktop + '">'
      return res.set('Cache-Control', 'no-store').type('html').send(source.replace('</head>', meta + '</head>'))
    }
    // Keep the previous hashed chunks available to windows opened before the switch.
    const body = active?.files.get(req.path) ?? (req.path.startsWith('/assets/') && previous?.get(req.path))
    if (!body) return next()
    res.set('Cache-Control', 'no-cache').type(extname(req.path)).send(body)
  }
  return { status, inspect, change, serve, bindRoutes, routes: () => active?.router,
    bindInstaller: value => { installer = value }, install }
}
