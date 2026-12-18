'use strict'

const NY27_ADMIN_URL = 'https://ny27.ozliginus.com/admin'
const NY27_ORIGIN = 'https://ny27.ozliginus.com'
const NY27_PARTITION = 'ny27-admin' // In-memory, shared only between NY27 windows.
const NY27_STUDIO_HINT = '#ny27-studio-client=v1'
const NY27_TRACK_HINT = '#ny27-studio-track-v1?'
const NY27_TRACK_CHANNEL = 'ny27-track-prefill'
const NY27_TRACK_WINDOW = NY27_ADMIN_URL + NY27_STUDIO_HINT

function requestField(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 120 &&
    value.trim() === value && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value)
}

function ny27TrackIntent(raw) {
  const prefix = NY27_ADMIN_URL + NY27_TRACK_HINT
  if (typeof raw !== 'string' || raw.length > 2400 || !raw.startsWith(prefix)) return null
  const args = new URLSearchParams(raw.slice(prefix.length))
  const title = args.get('title'), artist = args.get('artist')
  if (args.size !== 2 || !requestField(title) || !requestField(artist)) return null
  if (raw !== prefix + new URLSearchParams({ title, artist })) return null
  return { title, artist }
}

function isNy27AdminLink(raw) {
  // This is an action, not a generic external URL or redirect dispatcher.
  return raw === NY27_ADMIN_URL
}

function sameNy27Origin(raw, origin) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && u.origin === origin && !u.username && !u.password
  } catch { return false }
}

function secureNy27Session(s, origin = NY27_ORIGIN) {
  s.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  s.setPermissionCheckHandler(() => false)
  s.setDevicePermissionHandler(() => false)
  s.setDisplayMediaRequestHandler((_request, callback) => callback({}))
  s.on('will-download', e => e.preventDefault())
  // Protect subresources, redirects and fetch(), not only the visible page.
  // The admin uses HTTPS and same-origin fetches; it does not need WebSockets or frames.
  s.webRequest.onBeforeRequest((req, callback) => {
    callback({ cancel: req.resourceType === 'subFrame' || !sameNy27Origin(req.url, origin) })
  })
  // Keep the site's original CSP and restrict unneeded capabilities further.
  // No rewrite to authentication, CORS, Set-Cookie or other server headers.
  s.webRequest.onHeadersReceived((req, callback) => {
    if (req.resourceType !== 'mainFrame' || !sameNy27Origin(req.url, origin)) return callback({})
    const responseHeaders = { ...req.responseHeaders }
    const key = Object.keys(responseHeaders).find(name => name.toLowerCase() === 'content-security-policy')
      ?? 'Content-Security-Policy'
    responseHeaders[key] = [
      ...(responseHeaders[key] ?? []),
      "frame-src 'none'; frame-ancestors 'none'; object-src 'none'; worker-src 'none'; base-uri 'self'; " +
        "form-action 'self'; connect-src " + origin + ';',
    ]
    callback({ responseHeaders })
  })
}

function lockNy27Window(win, origin = NY27_ORIGIN, onTrackIntent) {
  const contents = win.webContents
  const guard = (event, legacyUrl) => {
    const url = event.url ?? legacyUrl
    if (event.isMainFrame === false || !sameNy27Origin(url, origin)) event.preventDefault()
  }
  contents.on('will-navigate', guard)
  contents.on('will-frame-navigate', guard)
  contents.on('will-redirect', guard)
  contents.on('will-attach-webview', e => e.preventDefault())
  win.on('page-title-updated', e => e.preventDefault())
  let activation = -Infinity
  if (onTrackIntent && origin === NY27_ORIGIN) {
    const here = () => contents.getURL() === NY27_TRACK_WINDOW && win.isFocused()
    const markActivation = () => { if (here()) activation = performance.now() }
    contents.on('before-mouse-event', (_event, input) => {
      if (input.type === 'mouseUp' && input.button === 'left') markActivation()
    })
    contents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && !input.isAutoRepeat && !input.alt && !input.control &&
          !input.meta && !input.shift && input.key === 'Enter') markActivation()
    })
    win.on('blur', () => { activation = -Infinity })
    contents.on('did-start-navigation', () => { activation = -Infinity })
  }
  contents.setWindowOpenHandler(details => {
    // The remote popup itself is always denied. A recent local mouse/keyboard
    // event may produce data only, from the pinned admin origin/path/fragment.
    if (onTrackIntent && origin === NY27_ORIGIN && contents.getURL() === NY27_TRACK_WINDOW &&
        win.isFocused() && performance.now() - activation <= 1000 &&
        details.disposition === 'foreground-tab' && !details.postBody &&
        (!details.referrer?.url || [NY27_ADMIN_URL, NY27_TRACK_WINDOW].includes(details.referrer.url))) {
      const track = ny27TrackIntent(details.url)
      if (track) {
        activation = -Infinity
        onTrackIntent(track)
      }
    }
    return { action: 'deny' }
  })
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
}

function ny27WindowOptions(parent, isolated) {
  return {
    parent,
    title: 'NY27 · ny27.ozliginus.com',
    width: 1050,
    height: 760,
    minWidth: 420,
    minHeight: 420,
    show: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    backgroundColor: '#171c22',
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      // Intentionally no preload and no connection to the Studio loopback bridge.
    },
  }
}

module.exports = {
  NY27_ADMIN_URL, NY27_ORIGIN, NY27_PARTITION, NY27_TRACK_WINDOW, NY27_TRACK_CHANNEL, isNy27AdminLink, ny27TrackIntent,
  secureNy27Session, lockNy27Window, ny27WindowOptions,
}
