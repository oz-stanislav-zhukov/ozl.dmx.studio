'use strict'

const { isLoopbackOrigin } = require('./bridge.cjs')

function sameOrigin(raw, origin) {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && !u.username && !u.password && u.origin === origin
  } catch { return false }
}

function approvedExternal(raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && (
      u.hostname === 'enginedj.com' ||
      // Only public DJ pages; the site's admin has its own window.
      (u.hostname === 'ny27.ozliginus.com' && /^\/@[a-z0-9][a-z0-9_.-]{1,31}$/.test(u.pathname) && !u.search && !u.hash) ||
      (u.hostname === 'github.com' &&
        (u.pathname === '/Cd1s/EngineX-OS' || u.pathname.startsWith('/Cd1s/EngineX-OS/')))
    )
  } catch { return false }
}

function validConsole(raw, fromInfo) {
  if (!fromInfo || !isLoopbackOrigin(fromInfo) || !isLoopbackOrigin(raw)) return false
  const target = new URL(raw)
  return target.hostname === '127.0.0.1' && !!target.port && target.origin === new URL(fromInfo).origin
}

function secureSession(s, getOrigin) {
  // Only Studio's own page may listen to a MIDI keyboard.
  // Chromium asks for 'midiSysex' even when the page wants plain notes.
  const midi = (permission, url) => {
    const origin = getOrigin()
    return (permission === 'midi' || permission === 'midiSysex') && !!origin && !!url && sameOrigin(url, origin)
  }
  s.setPermissionRequestHandler((_contents, permission, cb, details) => cb(midi(permission, details?.requestingUrl)))
  s.setPermissionCheckHandler((_contents, permission, requestingOrigin) => midi(permission, requestingOrigin))
  s.setDevicePermissionHandler(() => false)
  s.webRequest.onBeforeRequest((details, cb) => {
    const origin = getOrigin()
    const url = details.url
    const ownBlob = origin && url.startsWith('blob:' + origin + '/')
    const localSocket = origin && url.startsWith('ws:') && sameOrigin('http:' + url.slice(3), origin)
    const internal = url === 'about:blank' || /^data:(image\/|font\/)/i.test(url)
    cb({ cancel: !(origin && (sameOrigin(url, origin) || ownBlob || localSocket) || internal) })
  })
}

function lockNavigation(contents, origin) {
  const guard = (e, target) => {
    // Newer Electron emits structured navigation details.
    const raw = typeof target === 'string' ? target : (target?.url || e.url)
    if (!sameOrigin(raw, origin)) e.preventDefault()
  }
  contents.on('will-navigate', guard)
  contents.on('will-frame-navigate', guard)
  contents.on('will-redirect', guard)
  contents.on('will-attach-webview', e => e.preventDefault())
}

module.exports = { sameOrigin, approvedExternal, validConsole, secureSession, lockNavigation }
