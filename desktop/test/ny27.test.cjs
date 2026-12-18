'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { approvedExternal } = require('../policy.cjs')
const { NY27_ADMIN_URL, NY27_ORIGIN, NY27_PARTITION, isNy27AdminLink,
  secureNy27Session, lockNy27Window, ny27WindowOptions } = require('../ny27.cjs')

test('only the exact admin link invokes NY27; the general external URL allowlist does not change', () => {
  assert.equal(NY27_ADMIN_URL, 'https://ny27.ozliginus.com/admin')
  assert.ok(isNy27AdminLink(NY27_ADMIN_URL))
  assert.equal(approvedExternal(NY27_ADMIN_URL), false)
  for (const suffix of ['?x=1', '#redirect', '/', '/requests']) assert.equal(isNy27AdminLink(NY27_ADMIN_URL + suffix), false)
  for (const url of [
    'http://ny27.ozliginus.com/admin', 'https://ny27.ozliginus.com:444/admin',
    'https://ny27.ozliginus.com.evil.invalid/admin', 'https://user@ny27.ozliginus.com/admin',
    'http://127.0.0.1:17836/api/action', 'file:///C:/test', undefined,
  ]) assert.equal(isNy27AdminLink(url), false)
})

test('NY27 session allows only fixed HTTPS resources and does not rewrite auth headers', () => {
  const callbacks = {}
  const s = Object.assign(new EventEmitter(), {
    setPermissionRequestHandler: f => { callbacks.permission = f },
    setPermissionCheckHandler: f => { callbacks.check = f },
    setDevicePermissionHandler: f => { callbacks.device = f },
    setDisplayMediaRequestHandler: f => { callbacks.display = f },
    webRequest: {
      onBeforeRequest: f => { callbacks.request = f },
      onHeadersReceived: f => { callbacks.headers = f },
    },
  })
  const reply = (f, ...args) => {
    let value
    f(...args, v => { value = v })
    return value
  }
  secureNy27Session(s)
  assert.equal(reply(callbacks.permission, null, 'clipboard-read'), false)
  assert.equal(callbacks.check(), false)
  assert.equal(callbacks.device(), false)
  assert.deepEqual(reply(callbacks.display, {}), {})
  let preventDownload = false
  s.emit('will-download', { preventDefault: () => { preventDownload = true } })
  assert.equal(preventDownload, true)

  const request = (url, resourceType) => reply(callbacks.request, { url, resourceType }).cancel
  for (const [name, type] of [['/admin', 'mainFrame'], ['/assets/admin.js', 'script'], ['/api/admin/session', 'xhr']]) {
    assert.equal(request(NY27_ORIGIN + name, type), false)
  }
  assert.equal(request(NY27_ADMIN_URL, 'subFrame'), true)
  for (const url of [
    'http://ny27.ozliginus.com/admin', 'https://ny27.ozliginus.com:444/admin',
    'https://ny27.ozliginus.com.evil.invalid/admin', 'https://user@ny27.ozliginus.com/admin',
    'https://ny27.ozliginus.com./admin', 'https://localhost/', 'https://127.0.0.1:17836/api/status',
    'http://127.0.0.1:17836/api/action', 'ws://ny27.ozliginus.com/ws', 'wss://ny27.ozliginus.com/ws',
    'file:///C:/test', 'blob:' + NY27_ADMIN_URL, 'data:text/html,test', 'javascript:test', 'not a URL',
  ]) assert.equal(request(url, 'xhr'), true, url)

  const csp = { 'content-security-policy': ["default-src 'self'"], 'Set-Cookie': ['fixture=a; HttpOnly; Secure'] }
  const patched = reply(callbacks.headers, { url: NY27_ADMIN_URL, resourceType: 'mainFrame', responseHeaders: csp }).responseHeaders
  assert.deepEqual(patched['Set-Cookie'], csp['Set-Cookie'])
  assert.equal(patched['content-security-policy'][0], csp['content-security-policy'][0])
  assert.match(patched['content-security-policy'][1], /frame-src 'none';[^.]*connect-src https:\/\/ny27\.ozliginus\.com;/)
  assert.equal(csp['content-security-policy'].length, 1)
  assert.deepEqual(reply(callbacks.headers, { url: NY27_ORIGIN + '/api/admin/session', resourceType:'xhr', responseHeaders:csp }), {})
})

test('NY27 window does not inherit Node/preloads and refuses cross-origin navigation and popups', () => {
  const prefs = ny27WindowOptions({}, {}).webPreferences
  assert.equal(NY27_PARTITION.startsWith('persist:'), false)
  for (const name of ['sandbox', 'webSecurity', 'contextIsolation']) assert.equal(prefs[name], true)
  for (const name of ['nodeIntegration', 'nodeIntegrationInWorker', 'nodeIntegrationInSubFrames',
    'webviewTag', 'allowRunningInsecureContent', 'navigateOnDragDrop', 'devTools']) assert.equal(prefs[name], false)
  assert.equal(prefs.preload, undefined)
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler(f) { this.popup = f },
    setWebRTCIPHandlingPolicy(p) { this.rtcPolicy = p },
  })
  const win = Object.assign(new EventEmitter(), { webContents: contents })
  lockNy27Window(win)
  const blocked = (event, url, isMainFrame = true) => {
    let prevented = false
    contents.emit(event, { url, isMainFrame, preventDefault: () => { prevented = true } })
    return prevented
  }
  for (const nav of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    assert.equal(blocked(nav, NY27_ADMIN_URL), false)
    assert.equal(blocked(nav, 'http://127.0.0.1:17836/api/status'), true)
    assert.equal(blocked(nav, 'https://ny27.ozliginus.com.evil.invalid/'), true)
    assert.equal(blocked(nav, undefined), true)
  }
  assert.equal(blocked('will-frame-navigate', NY27_ADMIN_URL, false), true)
  assert.equal(blocked('will-attach-webview'), true)
  let pinnedTitle = false
  win.emit('page-title-updated', { preventDefault: () => { pinnedTitle = true } })
  assert.equal(pinnedTitle, true)
  assert.deepEqual(contents.popup({ url: NY27_ADMIN_URL }), { action: 'deny' })
  assert.equal(contents.rtcPolicy, 'disable_non_proxied_udp')
})
