import { app, dialog, Menu } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeNotifications, registerNotifications } from './main/notifications.mjs'
import { createTray } from './main/tray.mjs'
import { createMainWindow } from './main/window.mjs'
import { configureWindowsToast, registerInstalledShortcut } from './main/windows-toast.mjs'
import { connectWorkspace } from './main/workspace.mjs'

const root = app.getAppPath()
const channel = app.isPackaged && JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).sibChannel
const icon = channel ? join(process.resourcesPath, 'channel.ico') : join(import.meta.dirname, 'assets', 'sib.ico')
const preload = join(import.meta.dirname, 'preload', 'bridge.cjs')
let mainWindow, tray, service, installation
let quitting = false

configureWindowsToast(channel)

async function start() {
  registerInstalledShortcut()
  const installed = app.isPackaged && !channel && process.platform === 'win32'
  service = await connectWorkspace(app.isPackaged ? app.getPath('userData') : join(root, '.data'), channel || undefined,
    installed ? job => { installation = job; app.quit() } : undefined)

  const origin = service.url
  Menu.setApplicationMenu(null)
  let desktop
  try {
    desktop = JSON.parse(readFileSync(join(root, 'dist/version.json'), 'utf8')).desktop
  } catch { /* Older installations do not advertise desktop capabilities. */ }
  mainWindow = createMainWindow({ origin, icon, preload, desktop })
  const { win, activate } = mainWindow
  win.webContents.on('will-prevent-unload', (event) => {
    mainWindow.reveal()
    const leave = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: app.name,
      message: '当前有未保存的内容或尚未完成的提交。',
      detail: '离开后，未保存的内容将丢失。',
      buttons: ['继续编辑', '放弃并离开'],
      defaultId: 0,
      cancelId: 0,
    })
    // Electron prevents unloading by default; override it only on explicit confirmation.
    if (leave === 1) event.preventDefault()
    else {
      quitting = false
      installation?.cancel()
      installation = undefined
    }
  })
  win.on('close', (event) => {
    if (!quitting && tray && !tray.isDestroyed()) {
      event.preventDefault()
      win.hide()
    }
  })

  tray = createTray(icon, mainWindow)
  registerNotifications({ win, origin, tray, icon, activate })
  await win.loadURL(origin + '/team')
  mainWindow.reveal()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => mainWindow?.reveal())
  app.on('activate', () => mainWindow?.reveal())
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', async event => {
    closeNotifications()
    tray?.destroy()
    if (!installation) return service?.close?.()
    event.preventDefault()
    try {
      await service.close({ drain: true })
      app.relaunch(await installation.prepare())
    } catch (error) {
      console.error(error)
      dialog.showErrorBox('完整更新已停止', '备份或安装准备失败，未运行安装程序。请检查磁盘空间和文件权限。')
      app.relaunch()
    }
    app.exit()
  })
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error(error)
      dialog.showErrorBox('无法打开 SibTrack', error.message)
      app.quit()
    })
}
