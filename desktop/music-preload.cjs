'use strict'

// Local Studio preload only. The remote NY27 and EngineX windows have no preload.
const { contextBridge, ipcRenderer } = require('electron')

if (window.location.protocol === 'http:' &&
    ['127.0.0.1', '[::1]'].includes(window.location.hostname) && window.location.pathname === '/' &&
    !window.location.search && !window.location.hash) {
  contextBridge.exposeInMainWorld('ozlStudioAccount', {
    call: (op, data) => ipcRenderer.invoke('studio-account:call', op, data),
  })
  contextBridge.exposeInMainWorld('ozlMusic', {
    action: (op, id, query, rect) => ipcRenderer.invoke('music:action', op, id, query, rect),
    onState(callback) {
      const receive = (_, state) => callback(state)
      ipcRenderer.on('music:state', receive)
      return () => ipcRenderer.removeListener('music:state', receive)
    },
  })
}
