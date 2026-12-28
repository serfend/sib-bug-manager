import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const json = data => JSON.stringify(data, null, 2) + '\n'

export function selectChannels(target, flags) {
  const all = target === 'clients'
  const profiles = flags.filter(arg => ['dev', 'prod'].includes(arg))
  const options = ['--no-pause', '--check', ...(all ? ['--skip-ipa'] : ['dev', 'prod'])]
  if (!['clients', 'exe', 'apk', 'ipa'].includes(target) || flags.some(arg => !options.includes(arg)) ||
      profiles.length > 1 || new Set(flags).size !== flags.length)
    throw Error('用法：release.bat clients [--skip-ipa] 或 release.bat apk|exe|ipa [dev|prod] [--check] [--no-pause]')
  return {
    profiles: all ? ['dev', 'prod'] : [profiles[0] || 'dev'],
    channels: all ? (flags.includes('--skip-ipa') ? ['apk', 'exe'] : ['apk', 'exe', 'ipa']) : [target],
    check: flags.includes('--check'),
  }
}

export function serverOrigin(value, key) {
  // The same root is consumed by Electron, Android Uri and Foundation URL.
  const url = typeof value === 'string' && URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash || !/^https:\/\/[^\s/?#@\\]+\/?$/i.test(value))
    throw Error(`请设置 ${key} 或对应 appconfig 中的 server_url，须为 HTTPS 根地址，不带账号、路径、参数或片段。`)
  return url.origin
}

function environment(profile, product) {
  const key = 'SIB_' + profile.toUpperCase() + '_SERVER_URL'
  const url = process.env[key] ?? read(`app-builder/appconfig.${profile}.json`).server_url
  const serverUrl = serverOrigin(url, key)
  const name = product.display_names[profile]
  if (!name || !['android', 'ios', 'windows'].every(platform =>
    /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(product.identifiers[platform])))
    throw Error('请检查 product.json 中的显示名称和应用标识。')
  const id = platform => product.identifiers[platform] + (profile === 'dev' ? '.dev' : '')
  return { profile, name, serverUrl, windows: id('windows'), android: id('android'), ios: id('ios') }
}

function buildExe(stage, clients, npm) {
  const pkg = read('package.json')
  npm('build:frontend', { VITE_API_HOST: '' })
  for (const { profile, name, serverUrl, windows, version, base } of clients) {
    const dir = join(stage, 'windows-' + profile)
    const config = join(stage, profile + '.json')
    const dev = profile === 'dev'
    const icon = dev ? 'app-builder/common/icons/dev.ico' : pkg.build.win.icon
    const artifactName = base + '.exe'
    writeFileSync(config, json({
      ...pkg.build,
      directories: { output: dir },
      productName: name,
      appId: windows,
      extraMetadata: {
        name: pkg.name + (dev ? '-dev' : ''), productName: name, version,
        sibChannel: { profile, serverUrl, appId: windows },
      },
      extraResources: [{ from: icon, to: 'channel.ico' }],
      win: { ...pkg.build.win, icon },
      nsis: { ...pkg.build.nsis, shortcutName: name, artifactName },
    }))
    npm(['run', 'desktop:installer', '--', '--config=' + config])
    renameSync(join(dir, artifactName), join(stage, artifactName))
  }
}
