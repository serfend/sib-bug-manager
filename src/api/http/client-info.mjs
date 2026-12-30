import { isIP } from 'node:net'
import Bowser from 'bowser'

export function clientIp(req) {
  const ip = req.ip
  const address = isIP(ip) ? ip : req.socket.remoteAddress
  return address?.replace(/^::ffff:(?=\d+\.)/i, '')
}

const browsers = new Set(Object.values(Bowser.BROWSER_MAP))
const systems = new Set(Object.values(Bowser.OS_MAP))

// Unknown agents may be echoed verbatim by the parser. Keep only recognized labels.
export function clientInfo(req) {
  const agent = req.get('user-agent')?.slice(0, 512) || 'unknown'
  const { os, browser, platform } = Bowser.parse(agent)
  const kind = platform.type === 'tablet' || platform.type === 'mobile' ? platform.type : 'desktop'
  let system = systems.has(os.name) ? os.name : '未知系统'
  if (kind === 'tablet' && system === 'iOS') system = 'iPadOS'
  const version = os.version?.match(/^\d{1,3}/)?.[0]
  if (['iOS', 'iPadOS', 'Android'].includes(system) && version) system += ' ' + version
  let name = browsers.has(browser.name) ? browser.name : '未知浏览器'
  const major = browser.version?.match(/^\d{1,3}/)?.[0]
  if (/\bElectron\//i.test(agent)) name = 'SibTrack 桌面端'
  else if (major && browsers.has(browser.name)) name += ' ' + major
  return { ip: clientIp(req) ?? null, device: JSON.stringify({ system, browser: name, kind }) }
}
