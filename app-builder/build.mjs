import { readFileSync } from 'node:fs'

const read = file => JSON.parse(readFileSync(file, 'utf8'))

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
