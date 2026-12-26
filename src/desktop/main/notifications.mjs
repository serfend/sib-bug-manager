import { ipcMain, nativeImage, Notification } from 'electron'

const live = new Set()

export function registerNotifications({ win, origin, tray, icon, activate }) {
  ipcMain.handle('sib:notify', (event, message) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      new URL(event.senderFrame.url).origin !== origin
    )
      return false

    const { actor, issue, title, body } = message || {}
    if (
      !Number.isSafeInteger(actor) ||
      actor < 1 ||
      !Number.isSafeInteger(issue) ||
      issue < 0 ||
      typeof title !== 'string' ||
      typeof body !== 'string'
    )
      return false
    const details = { title: title.slice(0, 100), body: body.slice(0, 240) }
    return deliver(details, icon, tray, () => activate({ actor, issue }))
  })
}

function deliver(details, icon, tray, onClick) {
  // On Windows an unpacked development build can lack a registered toast shortcut.
  function balloon() {
    if (process.platform !== 'win32' || !tray || tray.isDestroyed()) return false
    try {
      tray.removeAllListeners('balloon-click')
      tray.once('balloon-click', onClick)
      tray.displayBalloon({ title: details.title, content: details.body, iconType: 'info', noSound: true })
      return true
    } catch (error) {
      console.warn('无法发送托盘通知', error.message)
      return false
    }
  }

  if (!Notification.isSupported()) return balloon()
  return new Promise((resolve) => {
    const toast = new Notification({ ...details, icon: nativeImage.createFromPath(icon), silent: true })
    live.add(toast)
    let timer = setTimeout(() => resolve(false), 5000)
    // Windows can emit 'failed' shortly after 'show' for an unregistered AppID.
    toast.once('show', () => {
      clearTimeout(timer)
      timer = setTimeout(() => resolve(true), 350)
    })
    toast.once('click', () => {
      live.delete(toast)
      onClick()
    })
    toast.once('close', () => live.delete(toast))
    function fallback() {
      clearTimeout(timer)
      live.delete(toast)
      resolve(balloon())
    }
    toast.once('failed', fallback)
    try {
      toast.show()
    } catch {
      fallback()
    }
  })
}

export function closeNotifications() {
  for (const toast of live) toast.close()
}
