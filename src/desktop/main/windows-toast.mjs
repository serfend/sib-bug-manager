import { app, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

let appId = 'com.sibtrack.desktop'

export function configureWindowsToast(channel) {
  if (process.platform !== 'win32') return
  if (channel) appId = channel.appId
  app.setAppUserModelId(app.isPackaged ? appId : process.execPath)
  app.setToastActivatorCLSID(channel?.profile === 'dev'
    ? '{03E6B650-B877-4D0D-8E08-A91EC93E6D44}'
    : '{07CCEBFE-58A8-4C86-9795-0D74AB97CFAC}')
}

export function registerInstalledShortcut() {
  if (!app.isPackaged || process.platform !== 'win32') return
  // Only complete the shortcut installed by NSIS. Never create one for an unpacked build.
  const shortcut = join(
    app.getPath('appData'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    app.name + '.lnk',
  )
  if (!existsSync(shortcut)) return
  try {
    const item = shell.readShortcutLink(shortcut)
    if (
      item.target.toLowerCase() === process.execPath.toLowerCase() &&
      item.toastActivatorClsid?.toLowerCase() !== app.toastActivatorCLSID.toLowerCase()
    ) {
      shell.writeShortcutLink(shortcut, 'update', {
        appUserModelId: appId,
        toastActivatorClsid: app.toastActivatorCLSID,
      })
    }
  } catch (error) {
    console.warn('无法更新桌面通知注册', error.message)
  }
}
