const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('shh', {
  do: (name, arg) => ipcRenderer.invoke('do', name, arg),
  onState: (fn) => ipcRenderer.on('state', (_, s) => fn(s)),
  onTag: (fn) => ipcRenderer.on('tag', (_, t) => fn(t)),
})
