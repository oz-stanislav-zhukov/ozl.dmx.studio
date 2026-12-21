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
  contextBridge.exposeInMainWorld('ozlNy27AdminKey', {
    get: () => ipcRenderer.invoke('ny27-admin-key:get'),
    save: key => typeof key === 'string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(key)
      ? ipcRenderer.invoke('ny27-admin-key:save', key)
      : Promise.reject(Error('Invalid admin key.')),
    clear: () => ipcRenderer.invoke('ny27-admin-key:clear'),
  })
  contextBridge.exposeInMainWorld('ozlNy27Orders', {
    status: () => ipcRenderer.invoke('ny27-orders:status'),
    list: () => ipcRenderer.invoke('ny27-orders:list'),
    setStatus(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
          !['id', 'revision', 'status'].every(key => Object.hasOwn(value, key)) ||
          typeof value.id !== 'string' || value.id.length !== 36 || !Number.isSafeInteger(value.revision) ||
          value.revision < 1 || !['queued', 'played', 'canceled'].includes(value.status)) {
        return Promise.resolve({ ok: false, code: 'invalid-input' })
      }
      return ipcRenderer.invoke('ny27-orders:set-status', {
        id: value.id, revision: value.revision, status: value.status,
      })
    },
    archive(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
          typeof value.id !== 'string' || value.id.length !== 36 || !Number.isSafeInteger(value.revision) ||
          value.revision < 1) {
        return Promise.resolve({ ok: false, code: 'invalid-input' })
      }
      return ipcRenderer.invoke('ny27-orders:archive', { id: value.id, revision: value.revision })
    },
    tracks: () => ipcRenderer.invoke('ny27-orders:tracks'),
    site: () => ipcRenderer.invoke('ny27-orders:site'),
    setSite(value) {
      if (!value || typeof value !== 'object' || typeof value.stream !== 'boolean' || typeof value.orders !== 'boolean') return Promise.resolve({ ok: false, code: 'invalid-input' })
      return ipcRenderer.invoke('ny27-orders:set-site', { stream: value.stream, orders: value.orders })
    },
    setTrack(value) {
      if (!value || typeof value !== 'object' || typeof value.id !== 'string' || value.id.length !== 36 ||
          typeof value.state !== 'string' || value.state.length > 16) return Promise.resolve({ ok: false, code: 'invalid-input' })
      return ipcRenderer.invoke('ny27-orders:set-track', { id: value.id, state: value.state, progress: value.progress,
        source: value.source, label: value.label, force: value.force })
    },
    onTracks(callback) {
      if (typeof callback !== 'function') return () => {}
      const handler = () => callback()
      ipcRenderer.on('ny27-orders:tracks-changed', handler)
      return () => ipcRenderer.removeListener('ny27-orders:tracks-changed', handler)
    },
    // Live queue: main listens to the site's public SSE feed and pings here.
    onChanged(callback) {
      if (typeof callback !== 'function') return () => {}
      const handler = () => callback()
      ipcRenderer.on('ny27-orders:changed', handler)
      ipcRenderer.send('ny27-orders:watch', true)
      return () => {
        ipcRenderer.removeListener('ny27-orders:changed', handler)
        ipcRenderer.send('ny27-orders:watch', false)
      }
    },
  })
  contextBridge.exposeInMainWorld('ozlNy27PublisherKey', {
    get: () => ipcRenderer.invoke('ny27-now-playing-key:get'),
    save: key => typeof key === 'string' && key.length >= 43 && key.length <= 128 && !/[^A-Za-z0-9_-]/.test(key)
      ? ipcRenderer.invoke('ny27-now-playing-key:save', key)
      : Promise.reject(Error('Invalid publisher key.')),
    clear: () => ipcRenderer.invoke('ny27-now-playing-key:clear'),
  })
  contextBridge.exposeInMainWorld('ozlNy27NowPlaying', {
    get: () => ipcRenderer.invoke('ny27-now-playing:get'),
    set: enabled => typeof enabled === 'boolean'
      ? ipcRenderer.invoke('ny27-now-playing:set', enabled)
      : Promise.reject(Error('Invalid publisher setting.')),
  })
  contextBridge.exposeInMainWorld('ozlNy27History', {
    get: () => ipcRenderer.invoke('ny27-history:get'),
    set: enabled => typeof enabled === 'boolean'
      ? ipcRenderer.invoke('ny27-history:set', enabled)
      : Promise.reject(Error('Invalid history setting.')),
  })
  let current
  contextBridge.exposeInMainWorld('ozlNy27Requests', {
    onPrefill(callback) {
      if (typeof callback !== 'function') return () => {}
      if (current) ipcRenderer.removeListener('ny27-track-prefill', current)
      const listener = (_event, value) => {
        const title = value?.title, artist = value?.artist
        if (typeof title !== 'string' || typeof artist !== 'string' ||
            !title.length || !artist.length || title.length > 120 || artist.length > 120) return
        callback({ title, artist })
      }
      current = listener
      ipcRenderer.on('ny27-track-prefill', listener)
      return () => {
        ipcRenderer.removeListener('ny27-track-prefill', listener)
        if (current === listener) current = undefined
      }
    },
  })
}
window.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement
  let last = ''
  const update = () => {
    const css = getComputedStyle(root)
    const color = css.getPropertyValue('--color-chrome-bg').trim()
    const symbolColor = css.getPropertyValue('--color-text-strong').trim()
    const hex = /^#[\da-f]{6}$/i
    if (hex.test(color) && hex.test(symbolColor) && last !== color + symbolColor) {
      last = color + symbolColor
      ipcRenderer.send('caption-palette', color, symbolColor)
    }
  }
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  window.addEventListener('load', update, { once: true })
  update()
}, { once: true })
