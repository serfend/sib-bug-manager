import { BrowserWindow, shell } from 'electron'
import { toolLinkError } from '../../shared/team-tools.mjs'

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
  contents.session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  const allowed = (url) =>
    url.origin === origin &&
    ['/', '/team', '/team/'].includes(url.pathname) &&
    (!url.search || (url.pathname === '/team' && url.search === '?recovery=1')) &&
    !url.username &&
    !url.password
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

  return { win, reveal, activate, openInBrowser }
}
