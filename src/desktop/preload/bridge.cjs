const { contextBridge, ipcRenderer } = require('electron')
ipcRenderer.on('sib:stop-sharing', () => window.dispatchEvent(new Event('sib:stop-sharing')))

contextBridge.exposeInMainWorld('sibDesktop', {
  host: process.argv.find(arg => arg.startsWith('--sib-desktop='))?.split('=')[1],
  notify: (message) => ipcRenderer.invoke('sib:notify', message),
  onActivate(callback) {
    const handler = (_, target) => callback(target)
    ipcRenderer.on('sib:activate', handler)
    return () => ipcRenderer.removeListener('sib:activate', handler)
  },
})
