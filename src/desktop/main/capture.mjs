import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, screen } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { globalCaptureKey } from '../../shared/shortcut.mjs'

async function snapshot() {
  const displays = screen.getAllDisplays()
  const active = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  // Convert each display independently. Scaling its absolute DIP origin by its
  // own DPI would put a mixed-scale secondary monitor in the wrong place.
  const windows = process.platform === 'win32'
  const scale = Math.max(...displays.map(display => display.scaleFactor))
  const tiles = displays.map(({ id, bounds }) => {
    const rect = windows ? screen.dipToScreenRect(null, bounds) : {
      x: Math.round(bounds.x * scale), y: Math.round(bounds.y * scale),
      width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale),
    }
    return { id: String(id), ...rect }
  })
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.max(...tiles.map(tile => tile.width)),
      height: Math.max(...tiles.map(tile => tile.height)),
    },
  })
  const x = Math.min(...tiles.map(tile => tile.x))
  const y = Math.min(...tiles.map(tile => tile.y))
  const images = tiles.map((tile, index) => {
    const source = sources.find(item => item.display_id === tile.id) ??
      (sources.length === tiles.length && !sources[index].display_id ? sources[index] : undefined)
    if (!source || source.thumbnail.isEmpty()) throw Error('无法获取屏幕')
    const size = source.thumbnail.getSize()
    // DIP rounding can introduce a spare pixel along a shared edge.
    const width = Math.abs(size.width - tile.width) <= 1 ? size.width : tile.width
    const height = Math.abs(size.height - tile.height) <= 1 ? size.height : tile.height
    return { x: tile.x - x, y: tile.y - y, width, height, png: source.thumbnail.toPNG() }
  })
  const width = Math.max(...images.map(image => image.x + image.width))
  const height = Math.max(...images.map(image => image.y + image.height))
  const bounds = windows ? screen.screenToDipRect(null, { x, y, width, height }) : {
    x: Math.round(x / scale), y: Math.round(y / scale),
    width: Math.round(width / scale), height: Math.round(height / scale),
  }
  return { bounds, frame: { width, height, images, active: displays.findIndex(d => d.id === active.id) } }
}

// The workspace may be remote. It can request an editor, but only the installed
// file-based window can receive pixels or submit a crop for copying/saving.
export function registerCapture({ win, preload, allowed, reveal }) {
  const main = win.webContents
  let binding = '', hide = false, pending = false, overlay, pixels
  const from = (event, contents) => contents && !contents.isDestroyed() &&
    event.sender === contents && event.senderFrame === contents.mainFrame
  const workspace = event => from(event, main) && allowed(new URL(main.getURL()))
  const editor = event => overlay && !overlay.isDestroyed() && from(event, overlay.webContents)

  async function start() {
    if (pending || overlay || win.isDestroyed()) return false
    pending = true
    const restore = hide && win.isVisible() && !win.isMinimized()
    try {
      if (restore) {
        win.hide()
        await delay(180)
      }
      const { bounds, frame } = await snapshot()
      if (win.isDestroyed()) return false
      pixels = frame
      const window = new BrowserWindow({
        ...bounds, show: false, frame: false, thickFrame: false, skipTaskbar: true, enableLargerThanScreen: true,
        resizable: false, movable: false, hasShadow: false, backgroundColor: '#15191f',
        webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      })
      overlay = window
      // Do not maximize: that constrains the overlay to one display's work area.
      window.setBounds(bounds)
      window.setAlwaysOnTop(true, 'screen-saver')
      const timeout = setTimeout(() => {
        if (!window.isDestroyed() && !window.isVisible()) window.destroy()
      }, 10000)
      window.once('closed', () => {
        clearTimeout(timeout)
        overlay = pixels = undefined
        if (restore) reveal()
      })
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', event => event.preventDefault())
      window.webContents.on('render-process-gone', () => window.destroy())
      await window.loadFile(join(app.getAppPath(), 'dist', 'capture.html'))
      return true
    } catch {
      if (overlay) overlay.destroy()
      else if (restore) reveal()
      pixels = undefined
      return false
    } finally { pending = false }
  }

  function unregister() {
    if (binding) globalShortcut.unregister(binding)
    binding = ''
  }
  ipcMain.handle('sib:configure-screenshot', (event, key, hideWindow) => {
    if (!workspace(event) || (key !== '' && !globalCaptureKey(key))) return false
    hide = hideWindow === true
    if (binding === key) return true
    unregister()
    if (!key) return true
    try {
      if (!globalShortcut.register(key, () => { void start() })) return false
      binding = key
      return true
    } catch { return false }
  })
  ipcMain.handle('sib:screenshot', event => workspace(event) && win.isFocused() && start())
  ipcMain.handle('sib:capture-frame', event => {
    if (!editor(event)) return
    const data = pixels
    pixels = undefined
    return data
  })
  ipcMain.on('sib:capture-ready', event => {
    if (!editor(event)) return
    overlay.show()
    overlay.focus()
  })
  ipcMain.on('sib:capture-close', event => { if (editor(event)) overlay.destroy() })
  ipcMain.handle('sib:capture-finish', async (event, format, bytes) => {
    if (!editor(event) || !['', 'png', 'jpg', 'bmp'].includes(format) || !(bytes instanceof Uint8Array)) return false
    if (!format) {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes))
      if (image.isEmpty()) throw Error('截图为空')
      clipboard.writeImage(image)
    } else {
      const path = await dialog.showSaveDialog(overlay, {
        title: '保存截图', defaultPath: 'SibTrack-' + Date.now() + '.' + format,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      })
      if (path.canceled || !path.filePath || !editor(event)) return false
      await writeFile(path.filePath, bytes)
    }
    return true
  })
  function reset() {
    unregister()
    overlay?.destroy()
  }
  main.on('did-start-navigation', (_event, url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) reset()
  })
  main.on('render-process-gone', reset)
  win.on('closed', reset)
  app.on('will-quit', unregister)
}
