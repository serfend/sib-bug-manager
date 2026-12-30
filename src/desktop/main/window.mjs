import { BrowserWindow, desktopCapturer, dialog, Menu, shell } from 'electron'
import { toolLinkError } from '../../shared/team-tools.mjs'
import { registerCapture } from './capture.mjs'

// Keep the list of local window titles and the final consent prompt out of
// the web client, including when the workspace is hosted remotely.
async function pickScreen(win, valid) {
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 0, height: 0 } })
  if (!valid() || !sources.length) return null
  const source = await new Promise(resolve => {
    const items = sources.map(item => ({
      label: (item.id.startsWith('screen:') ? '整个屏幕 · ' : '窗口 · ') + item.name.replaceAll('&', '&&'),
      click: () => resolve(item),
    }))
    const menu = Menu.buildFromTemplate([
      { label: '选择共享画面', enabled: false }, { type: 'separator' }, ...items,
      { type: 'separator' }, { label: '取消', click: () => resolve(null) },
    ])
    menu.popup({ window: win, callback: () => resolve(null) })
  })
  if (!source || !valid()) return null
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'SibTrack 远程协助',
    message: source.id.startsWith('screen:') ? '共享整个屏幕？' : '共享此窗口？',
    detail: source.name + '\n\n对方将看到所选画面。请先隐藏敏感信息。',
    buttons: ['取消', '开始共享'], cancelId: 0, defaultId: 0,
  })
  return response === 1 && valid() ? { video: source } : null
}

export function createMainWindow({ origin, icon, preload, desktop }) {
  const win = new BrowserWindow({
    title: 'SibTrack',
    width: 1440,
    height: 935,
    minWidth: 800,
    minHeight: 560,
    show: false,
    icon,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload,
      additionalArguments: /^[a-f0-9]{64}$/.test(desktop) ? ['--sib-desktop=' + desktop] : [],
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  })

  const contents = win.webContents
  const allowed = (url) =>
    url.origin === origin &&
    ['/', '/team', '/team/'].includes(url.pathname) &&
    (!url.search || (url.pathname === '/team' && url.search === '?recovery=1')) &&
    !url.username &&
    !url.password
  // Electron checks display-capture before requesting a source. Never grant
  // even that first permission without native consent for this one request.
  let picking = false, selection
  contents.session.setPermissionRequestHandler(async (sender, permission, reply, details) => {
    if (sender !== contents || permission !== 'display-capture' || !details.isMainFrame ||
        details.mediaTypes?.join() !== 'video' || picking || selection ||
        details.securityOrigin !== origin + '/' || !allowed(new URL(details.requestingUrl))) return reply(false)
    const frame = contents.mainFrame
    const valid = () => !win.isDestroyed() && win.isVisible() && frame === contents.mainFrame &&
      allowed(new URL(contents.getURL()))
    picking = true
    const streams = await pickScreen(win, valid).catch(() => null)
    picking = false
    if (!streams) return reply(false)
    const granted = { frame, streams }
    selection = granted
    setTimeout(() => { if (selection === granted) selection = undefined }, 1000)
    reply(true)
  })
  contents.session.setDisplayMediaRequestHandler((request, reply) => {
    const granted = selection
    selection = undefined
    if (!granted || win.isDestroyed() || !win.isVisible() || request.frame !== granted.frame ||
        request.securityOrigin !== origin + '/' || !request.userGesture || request.audioRequested ||
        !request.videoRequested) return reply(null)
    reply(granted.streams)
  })
  win.on('hide', () => contents.send('sib:stop-sharing'))
  contents.on('will-navigate', (e, url) => {
    if (!allowed(new URL(url))) e.preventDefault()
  })
  contents.on('will-redirect', (e) => e.preventDefault())
  contents.setWindowOpenHandler(({ url, frameName }) => {
    const next = new URL(url)
    if ((allowed(next) && /^#\d+$/.test(next.hash)) ||
        (frameName === 'sib-team-tool' && !toolLinkError(url))) {
      void shell.openExternal(next.href)
    }
    return { action: 'deny' }
  })

  function reveal() {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  function activate(target) {
    reveal()
    if (!win.isDestroyed()) win.webContents.send('sib:activate', target)
  }

  function openInBrowser() {
    const url = new URL(contents.getURL() || origin)
    return shell.openExternal(allowed(url) ? url.origin + url.pathname : origin)
  }

  registerCapture({ win, preload, allowed, reveal })
  return { win, reveal, activate, openInBrowser }
}
