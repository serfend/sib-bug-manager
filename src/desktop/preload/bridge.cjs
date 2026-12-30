const { contextBridge, ipcRenderer } = require('electron')
ipcRenderer.on('sib:stop-sharing', () => window.dispatchEvent(new Event('sib:stop-sharing')))

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('captureWindow', {
    frame: () => ipcRenderer.invoke('sib:capture-frame'),
    ready: () => ipcRenderer.send('sib:capture-ready'),
    close: () => ipcRenderer.send('sib:capture-close'),
    finish: (format, bytes) => ipcRenderer.invoke('sib:capture-finish', format, bytes),
  })
} else contextBridge.exposeInMainWorld('sibDesktop', {
  screenshot: () => ipcRenderer.invoke('sib:screenshot'),
  configureScreenshot: (key, hide) => ipcRenderer.invoke('sib:configure-screenshot', key, hide),
  host: process.argv.find(arg => arg.startsWith('--sib-desktop='))?.split('=')[1],
  notify: (message) => ipcRenderer.invoke('sib:notify', message),
  onActivate(callback) {
    const handler = (_, target) => callback(target)
    ipcRenderer.on('sib:activate', handler)
    return () => ipcRenderer.removeListener('sib:activate', handler)
  },
})
