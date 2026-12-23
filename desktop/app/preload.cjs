// The few things the program's page may ask of the desktop program. Nothing of Node or Windows is handed over.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hriDesktop', {
  info: () => ipcRenderer.invoke('hri:info'),
  printers: () => ipcRenderer.invoke('hri:printers'),
  printRaw: (name, bytes) => ipcRenderer.invoke('hri:print-raw', name, bytes),
  set: (patch) => ipcRenderer.invoke('hri:set', patch),
})
