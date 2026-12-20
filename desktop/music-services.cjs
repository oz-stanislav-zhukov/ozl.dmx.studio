'use strict'

// VK domains and isolated web player approach adapted from web3daemon/Vela.
// See Vela-LICENSE.txt. No Studio preload, credential extraction or shared cookies.
const domains = { vk: ['vk.ru', 'vk.com', 'vk.id'], tidal: ['tidal.com'], apple: ['apple.com'] }
function allowed(provider, raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
      domains[provider].some(d => u.hostname === d || u.hostname.endsWith('.' + d))
  } catch { return false }
}

function destination(provider, query) {
  if (!['vk', 'tidal', 'apple'].includes(provider) || typeof query !== 'string' || query.length > 256 ||
      /[\x00-\x1f\x7f]/.test(query)) throw Error('Invalid music request')
  const q = query.trim()
  if (provider === 'apple') {
    if (!q) return 'https://music.apple.com/'
    const song = /^([a-z]{2})\/(\d{1,20})$/.exec(q)
    if (song) return 'https://music.apple.com/' + song[1] + '/song/' + song[2]
    return 'https://music.apple.com/search?' + new URLSearchParams({ term: q })
  }
  if (!q) return provider === 'vk' ? 'https://vk.ru/music' : 'https://login.tidal.com/'
  const target = new URL(provider === 'vk' ? 'https://vk.ru/audio?section=search' : 'https://tidal.com/search')
  target.searchParams.set('q', q)
  return target.href
}

function registerMusic(parent, origin, bridge) {
  const { WebContentsView, session, ipcMain, shell } = require('electron')
  const { isLocalPublisherFrame } = require('./ny27-now-playing.cjs')
  const studio = parent.webContents
  const profiles = new Map()
  let active
  function profile(id) {
    if (!profiles.has(id)) {
      const s = session.fromPartition('persist:music-' + id, { cache: false })
      s.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
      s.setPermissionCheckHandler(() => false)
      s.setDevicePermissionHandler(() => false)
      s.on('will-download', event => event.preventDefault())
      s.webRequest.onBeforeRequest((req, cb) => {
        if (req.resourceType === 'mainFrame') return cb({ cancel: !allowed(id, req.url) })
        cb({ cancel: !/^(https:|wss:|data:|blob:)/.test(req.url) })
      })
      profiles.set(id, s)
    }
    return profiles.get(id)
  }
  function close() {
    if (!active) return
    const { view, children } = active
    active = undefined
    for (const child of children) if (!child.isDestroyed()) child.destroy()
    if (!parent.isDestroyed()) parent.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false })
  }
  function resize(rect) {
    if (!active || !rect || !['x','y','width','height'].every(k => Number.isFinite(rect[k]))) return
    const [w,h] = parent.getContentSize()
    const scale = studio.getZoomFactor()
    const px = key => Math.round(rect[key] * scale)
    const x = Math.max(0,px('x')), y = Math.max(64,px('y'))
    const width = Math.min(w-x,px('width')), height = Math.min(h-y,px('height'))
    if (width < 80 || height < 50) return active.view.setVisible(false)
    active.view.setBounds({x,y,width,height})
    active.view.setVisible(true)
  }
  function open(id, url, rect) {
    close()
    const prefs = { session: profile(id), sandbox:true, contextIsolation:true, nodeIntegration:false, webSecurity:true, spellcheck:false,
      // Apple's page asks Windows for a passkey by itself and its prompt covers the sign-in form.
      ...(id === 'apple' && { disableBlinkFeatures: 'WebAuth' }) }
    const view = new WebContentsView({webPreferences:prefs})
    const wc = view.webContents
    const current = {view, children:new Set()}
    active = current
    parent.contentView.addChildView(view)
    view.setVisible(false)
    resize(rect)
    function report(state) {
      if (current !== active || studio.isDestroyed()) return
      if (state.startsWith('failed')) view.setVisible(false)
      studio.send('music:state', state)
    }
    wc.setWindowOpenHandler(({url}) => allowed(id,url) && !current.children.size
      ? { action:'allow', overrideBrowserWindowOptions:{parent, autoHideMenuBar:true, webPreferences:prefs} }
      : { action:'deny' })
    wc.on('did-create-window', child => {
      current.children.add(child)
      child.webContents.setWindowOpenHandler(() => ({action:'deny'}))
      child.once('closed', () => current.children.delete(child))
    })
    wc.on('before-input-event', (e, key) => {
      if (key.type === 'keyDown' && key.key === 'Escape') { e.preventDefault(); report('close'); close() }
    })
    wc.on('did-navigate', (_, _url, code) => report(code >= 400 ? 'failed-' + code : 'ready'))
    wc.on('render-process-gone', () => report('failed'))
    wc.on('did-fail-load', (_, code, _text, _url, main) => {
      if (main && code !== -3) report('failed')
    })
    wc.loadURL(url).catch(e => { if (e.code !== 'ERR_ABORTED') report('failed') })
  }
  const apple = require('./apple-search.cjs').createAppleSearch({
    rank: require('./music-catalog.cjs').rank, country: () => require('electron').app.getLocaleCountryCode() })
  let library, access
  const { createNumarkLibrary, loadLibrary } = require('./numark-library.cjs')
  const profileDirectory = () => require('electron').app.getPath('userData')
  function consoleAccess() {
    access ??= require('./console-access.cjs').createConsoleAccess({
      directory: profileDirectory(), safeStorage: require('electron').safeStorage })
    return access
  }
  const catalog = require('./music-catalog.cjs').catalog({
    library: { backup: drive => require('./numark-library.cjs').backupLibrary(profileDirectory(), loadLibrary(() => origin), drive),
      find(queries) {
      library ??= createNumarkLibrary({ directory: profileDirectory(), load: loadLibrary(() => origin) })
      return library.find(queries)
    } },
    access: consoleAccess,
    parent, session, WebContentsView, profile, allowed, destination, ...bridge
  })
  ipcMain.handle('music:action', async (event, op, id, query, rect) => {
    if (!isLocalPublisherFrame(event,studio,origin)) throw Error('Unavailable')
    if (id === 'apple') {
      if (op === 'search') return apple.search(query)
      if (op === 'cancel') return apple.cancel()
      // Only whether Apple's sign-in cookie is there, its value is never used.
      if (op === 'auth') return { ready: (await profile(id).cookies.get({ name: 'media-user-token' }).catch(() => [])).length > 0 }
      if (['send', 'poll'].includes(op)) throw Error('Invalid music action')
    }
    if (['search','cancel','send','poll','console','drives','auth','library','console-status','console-save','console-clear'].includes(op)) return catalog.action(op,id,query,rect)
    if (op === 'track') {
      if (id === 'vk' && /^-?\d+_\d+$/.test(query)) return shell.openExternal('https://vk.ru/audio'+query)
      if (id === 'tidal' && /^\d+$/.test(query)) return shell.openExternal('https://tidal.com/track/'+query)
      throw Error('Invalid track')
    }
    if (op === 'close') return close()
    if (op === 'resize') return resize(rect)
    const url = destination(id,query)
    if (op === 'open') {
      if (!rect || !['x','y','width','height'].every(key => Number.isFinite(rect[key]))) throw Error('Invalid player area')
      return open(id,url,rect)
    }
    if (op === 'browser') return shell.openExternal(url)
    if (op === 'clear') {
      close()
      if (id !== 'apple') await catalog.action('forget',id)
      await profile(id).clearStorageData()
      await profile(id).clearCache()
      return
    }
    throw Error('Invalid music action')
  })
  studio.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) { apple.cancel(); catalog.close(); close() } })
  studio.once('destroyed', close)
  parent.once('closed', () => { apple.cancel(); catalog.close(); close(); ipcMain.removeHandler('music:action') })
}
module.exports = { allowed, destination, registerMusic }
