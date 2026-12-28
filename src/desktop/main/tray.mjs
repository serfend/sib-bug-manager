import { app, Menu, nativeImage, Tray } from 'electron'

export function createTray(icon, { reveal, activate, openInBrowser }) {
  const tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }))
  tray.setToolTip(app.name + ' · 缺陷管理')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 ' + app.name, click: reveal },
      { label: '消息中心', click: () => activate({ issue: 0 }) },
      { label: '在浏览器中打开', click: openInBrowser },
      { type: 'separator' },
      { label: '退出 ' + app.name, click: () => app.quit() },
    ]),
  )
  tray.on('click', reveal)
  return tray
}
