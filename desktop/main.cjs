'use strict'

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, session, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { deviceKeys, readSettings, prepareConfig, projectSource, startBridge, consumeNowPlayingEnv } = require('./bridge.cjs')
const { isLocalPublisherFrame } = require('./ny27-now-playing.cjs')
const { createPublisherKeyVault, loadPublisherKey, createPublisherKeyControl,
  registerPublisherKeyIpc } = require('./ny27-publisher-key.cjs')
const { sameOrigin, approvedExternal, validConsole, secureSession, lockNavigation } = require('./policy.cjs')
const { NY27_ADMIN_URL, NY27_ORIGIN, NY27_PARTITION, NY27_TRACK_WINDOW, NY27_TRACK_CHANNEL,
  isNy27AdminLink, secureNy27Session, lockNy27Window,
  ny27WindowOptions } = require('./ny27.cjs')
const { createNy27AdminVault } = require('./ny27-admin-vault.cjs')
const { registerNy27AdminIpc, createNy27AdminSession, createNy27AdminAccess, isStudioAdminFrame } = require('./ny27-admin-access.cjs')
const { createNy27QueueEvents } = require('./ny27-queue-events.cjs')
const { createNy27Orders, ordersPartition, registerNy27OrdersIpc, secureNy27OrdersSession } = require('./ny27-orders.cjs')
const { createStudioAccount, registerStudioAccountIpc } = require('./studio-account.cjs')
const { createPanelShare } = require('./studio-panel-share.cjs')
const { createStageLight } = require('./studio-stage-light.cjs')
const { createAccountRemote } = require('./studio-account-remote.cjs')
const { createAccountSsh } = require('./studio-account-ssh.cjs')
const { createAccountStore } = require('./studio-account-store.cjs')
const { createDocument } = require('./studio-account-document.cjs')
const { createFileSeal } = require('./studio-account-seal.cjs')
const { createLightShare, createLiveShare, createPlayDelivery } = require('./studio-account-plays.cjs')

// Only the Go bridge receives this explicit opt-in, never a renderer or admin window.
let nowPlayingLaunch = consumeNowPlayingEnv()
app.setName('ozl.dmx.studio')
app.enableSandbox()
// An explicit local profile also lets operators keep independent setups. Resolve
// this before Electron's process lock and before opening any bridge or session.
const selectedProfile = app.commandLine.getSwitchValue('studio-profile')
if (selectedProfile) {
  if (!path.isAbsolute(selectedProfile)) throw Error('--studio-profile requires an absolute path')
  fs.mkdirSync(selectedProfile, { recursive: true })
  app.setPath('userData', selectedProfile)
  app.setPath('sessionData', selectedProfile)
}
const onWindows = process.platform === 'win32'
const title = 'Engine Studio'
const captionHeight = 34
let mainWindow, consoleWindow, ny27Window, ny27Session, bridge, origin, closing = false, allowQuit = false
let ny27AdminAccess, ny27OrdersControl, ny27Preparing = false, ny27NeedsReload = false

function focusMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function sourceConfig(folders) {
  for (const folder of folders.filter(Boolean)) {
    const nextToApp = projectSource(folder)
    if (nextToApp) return nextToApp
    // A portable build still inside this exact checkout may import the *device*
    // settings. Never read arbitrary parent connection.json or the SSH directory.
    let cursor = folder
    for (let i = 0; i < 6; i++, cursor = path.dirname(cursor)) {
      if (path.basename(cursor) !== 'ozl.dmx.studio') continue
      const mod = path.join(cursor, 'go.mod')
      if (fs.existsSync(mod) && /^module ozl\.dmx\.studio\s/m.test(fs.readFileSync(mod, 'utf8'))) {
        const src = projectSource(cursor)
        if (src) return src
      }
    }
  }
}

const prefs = { nodeIntegration: false, contextIsolation: true, sandbox: true,
  webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, devTools: false }

async function getBridgeInfo() {
  const res = await fetch(origin + '/api/info', { redirect: 'error', signal: AbortSignal.timeout(2400) })
  if (!res.ok) throw Error('Bridge info: HTTP ' + res.status)
  return res.json()
}

function getNy27Session() {
  if (!ny27Session) {
    const isolated = session.fromPartition(NY27_PARTITION, { cache: false })
    secureNy27Session(isolated)
    ny27Session = isolated
  }
  return ny27Session
}

async function openNy27(parent) {
  if (closing || parent.isDestroyed() || ny27Preparing) return
  const target = onWindows ? NY27_TRACK_WINDOW : NY27_ADMIN_URL
  if (ny27Window && !ny27Window.isDestroyed()) {
    const existing = ny27Window
    if (ny27NeedsReload) {
      ny27Preparing = true
      try { await existing.loadURL(target); ny27NeedsReload = false } finally { ny27Preparing = false }
    }
    if (existing.isDestroyed() || closing) return
    if (existing.isMinimized()) existing.restore()
    if (!existing.isVisible()) existing.show()
    existing.focus()
    return
  }
  const child = new BrowserWindow(ny27WindowOptions(parent, getNy27Session()))
  ny27Window = child
  child.once('closed', () => { if (ny27Window === child) ny27Window = undefined })
  try {
    child.removeMenu()
    lockNy27Window(child, NY27_ORIGIN, onWindows ? track => {
      if (closing || ny27Window !== child || mainWindow !== parent ||
          child.isDestroyed() || parent.isDestroyed() ||
          !sameOrigin(parent.webContents.getURL(), origin) || parent.webContents.getURL() !== origin + '/') return
      // Deliver plain fields to the local Studio only. The child keeps its own
      // isolated cookies/session and can be reopened without signing in again.
      parent.webContents.send(NY27_TRACK_CHANNEL, track)
      child.hide()
      focusMain()
    } : undefined)
    // The Studio renderer cannot choose the URL, session, options or body.
    ny27Preparing = true
    ny27NeedsReload = false
    if (onWindows) await ny27AdminAccess?.authorizeStored().catch(() => {})
    if (closing || child.isDestroyed()) return
    await child.loadURL(target)
    if (!closing && !child.isDestroyed()) child.show()
  } catch {
    if (child.isDestroyed()) return
    child.destroy()
    if (!closing && !parent.isDestroyed()) {
      await dialog.showMessageBox(parent, {
        type: 'warning', title: 'NY27',
        message: 'Не удалось открыть админку NY27 / Could not open NY27 admin',
        detail: 'Проверь подключение и попробуй ещё раз. / Check your connection and try again.',
      })
    }
  } finally {
    ny27Preparing = false
  }
}

async function openLink(raw) {
  if (closing) return
  if (approvedExternal(raw)) {
    await shell.openExternal(raw)
    return
  }
  const info = await getBridgeInfo()
  if (!validConsole(raw, info.consoleURL)) return
  const consoleOrigin = new URL(raw).origin
  if (consoleWindow && !consoleWindow.isDestroyed()) {
    if (sameOrigin(consoleWindow.webContents.getURL(), consoleOrigin)) {
      consoleWindow.focus()
      return
    }
    consoleWindow.close()
  }
  // Use a different sandbox and separate cookies for the actual EngineX Console.
  const isolated = session.fromPartition('console-' + new URL(raw).port)
  secureSession(isolated, () => consoleOrigin)
  const child = new BrowserWindow({ title: 'EngineX Console', parent: mainWindow,
    width: 1040, height: 720, show: false, backgroundColor: '#171c22',
    autoHideMenuBar: true, webPreferences: { ...prefs, session: isolated } })
  consoleWindow = child
  if (onWindows) child.removeMenu()
  lockNavigation(child.webContents, consoleOrigin)
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  child.once('closed', () => { if (consoleWindow === child) consoleWindow = undefined })
  await child.loadURL(consoleOrigin)
  child.show()
}

// Tells this computer's track work from another DJ's. Random, kept out of the synced settings.
function studioDevice(data) {
  const file = path.join(data, 'studio-device.txt')
  try {
    const id = fs.readFileSync(file, 'utf8').trim()
    if (/^[0-9a-f-]{36}$/.test(id)) return id
  } catch {}
  const id = require('node:crypto').randomUUID()
  try { fs.writeFileSync(file, id) } catch {}
  return id
}

async function start() {
  const exeDir = path.dirname(app.getPath('exe'))
  const portableDir = onWindows ? process.env.PORTABLE_EXECUTABLE_DIR : undefined
  const data = app.getPath('userData')
  const config = prepareConfig(data, [sourceConfig([portableDir, exeDir])])
  const resources = path.join(process.resourcesPath, 'bridge')
  const exe = path.join(resources, onWindows ? 'bridge.exe' : 'bridge')
  const publisherVault = onWindows ? createPublisherKeyVault(data, safeStorage) : null
  const publisherBoot = await loadPublisherKey(publisherVault, nowPlayingLaunch)
  nowPlayingLaunch = undefined
  try {
    bridge = startBridge(exe, config, path.join(resources, 'profiles'), publisherBoot.launch)
  } finally {
    publisherBoot.launch = undefined
  }
  const ready = await bridge.ready
  origin = ready.origin
  const info = await getBridgeInfo()
  if (info.version !== ready.version || !info.connectionState ||
      path.resolve(info.connectionState.configPath) !== path.resolve(config)) {
    throw Error('The local bridge did not confirm its version and configuration.')
  }
  if (closing) return
  const desktopSession = session.fromPartition('persist:studio')
  secureSession(desktopSession, () => origin)
  if (onWindows) Menu.setApplicationMenu(null)
  mainWindow = new BrowserWindow({
    title, width: 1440, height: 860, minWidth: 740, minHeight: 480, show: false,
    autoHideMenuBar: onWindows, backgroundColor: '#161b20',
    ...(onWindows ? { titleBarStyle: 'hidden', titleBarOverlay: {
      color: '#161b20', symbolColor: '#e4e9ef', height: captionHeight,
    } } : {}),
    // backgroundThrottling off: a minimised Studio still sends the party sound
    // and the stage light on time (Chromium slows hidden timers to 1/s).
    webPreferences: { ...prefs, session: desktopSession, backgroundThrottling: false,
      preload: path.join(__dirname, onWindows ? 'preload.cjs' : 'music-preload.cjs') },
  })
  const w = mainWindow
  const contents = w.webContents
  lockNavigation(contents, origin)
  require('./music-services.cjs').registerMusic(w, origin, {getBridgeInfo,openLink})
  // NY27 keys join on Windows only; elsewhere a snapshot carries them untouched.
  const accountKeys = {}
  if (onWindows) {
    // On a Mac even the question "is it available" opens the keychain window.
    const vault = createNy27AdminVault(data, process.platform !== 'darwin' ? safeStorage : {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: text => safeStorage.encryptStringAsync(text), decryptStringAsync: bytes => safeStorage.decryptStringAsync(bytes) })
    const admin = createNy27AdminAccess(vault, () => createNy27AdminSession(getNy27Session()))
    const orders = createNy27Orders(vault, () => {
      const isolated = session.fromPartition(ordersPartition, { cache: false })
      secureNy27OrdersSession(isolated)
      return isolated
    }, undefined, undefined, undefined, studioDevice(data))
    ny27AdminAccess = admin
    ny27OrdersControl = orders
    const credentialChange = async change =>
      await orders.withCredentialChange(change) ?? { ...await admin.get(), code: 'busy' }
    const removeOrdersIpc = registerNy27OrdersIpc(ipcMain, contents, origin, orders, () => closing)
    const queueEvents = createNy27QueueEvents(() => {
      if (!closing && !contents.isDestroyed()) contents.send('ny27-orders:changed')
    }, { tracks: () => {
      if (!closing && !contents.isDestroyed()) contents.send('ny27-orders:tracks-changed')
    } })
    const watchQueue = (event, on) => {
      if (!closing && isStudioAdminFrame(event, contents, origin) && typeof on === 'boolean') queueEvents.watch(on)
    }
    ipcMain.on('ny27-orders:watch', watchQueue)
    contents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => { if (mainFrame) queueEvents.watch(false) })
    const removeAdminIpc = registerNy27AdminIpc(ipcMain, contents, origin, {
      get: admin.get,
      save: key => credentialChange(() => admin.save(key)),
      clear: () => credentialChange(admin.clear),
    }, {
      closing: () => closing,
      signedIn: () => { ny27NeedsReload = true },
      cleared: () => { if (ny27Window && !ny27Window.isDestroyed()) ny27Window.destroy() },
    })
    const publisher = createPublisherKeyControl(publisherVault, bridge.nowPlaying, publisherBoot.code, bridge.history)
    accountKeys.admin = { read: vault.read,
      save: async key => (await credentialChange(() => admin.save(key))).code }
    accountKeys.publisher = { read: publisherVault.read, save: async key => (await publisher.save(key)).code }
    const removePublisherKeyIpc = registerPublisherKeyIpc(ipcMain, contents, origin, publisher, () => closing)
    ipcMain.handle('ny27-now-playing:get', (event, ...args) => {
      if (closing || !isLocalPublisherFrame(event, contents, origin) || args.length) throw Error('Unavailable.')
      return publisher.publishing()
    })
    ipcMain.handle('ny27-now-playing:set', (event, ...args) => {
      if (closing || !isLocalPublisherFrame(event, contents, origin) || args.length !== 1 || typeof args[0] !== 'boolean') {
        throw Error('Unavailable.')
      }
      return publisher.setPublishing(args[0])
    })
    ipcMain.handle('ny27-history:get', (event, ...args) => {
      if (closing || !isLocalPublisherFrame(event, contents, origin) || args.length) throw Error('Unavailable.')
      return publisher.historyStatus()
    })
    ipcMain.handle('ny27-history:set', (event, ...args) => {
      if (closing || !isLocalPublisherFrame(event, contents, origin) || args.length !== 1 || typeof args[0] !== 'boolean') {
        throw Error('Unavailable.')
      }
      return publisher.setHistory(args[0])
    })
    w.once('closed', () => {
      removePublisherKeyIpc()
      removeAdminIpc()
      removeOrdersIpc()
      ipcMain.removeListener('ny27-orders:watch', watchQueue)
      queueEvents.close()
      orders.close()
      ny27OrdersControl = undefined
      ny27AdminAccess = undefined
      ipcMain.removeHandler('ny27-now-playing:get')
      ipcMain.removeHandler('ny27-now-playing:set')
      ipcMain.removeHandler('ny27-history:get')
      ipcMain.removeHandler('ny27-history:set')
    })
  }
  const accountSsh = createAccountSsh(data)
  const account = createStudioAccount({
    store: createAccountStore(data, process.platform === 'darwin' ? createFileSeal(data, safeStorage) : safeStorage), remote: createAccountRemote(), ssh: accountSsh,
    document: createDocument({ version: info.version, readConnection: () => readSettings(config),
      connectionKeys: deviceKeys, keys: accountKeys, ssh: accountSsh }),
  })
  const removeAccountIpc = registerStudioAccountIpc(ipcMain, contents, origin, account, () => closing)
  const playDelivery = createPlayDelivery({ profile: data, rpc: bridge.plays, account })
  playDelivery.start()
  account.playerChanged = () => { void playDelivery.run().then(playDelivery.run) }
  const liveShare = createLiveShare({ rpc: bridge.plays, account })
  liveShare.start()
  const panelShare = createPanelShare({ origin, account, shrink: bytes => {
    const image = nativeImage.createFromBuffer(bytes)
    return image.isEmpty() ? null : image.resize({ width: 144, quality: 'best' }).toJPEG(84)
  } })
  panelShare.start()
  const lightShare = createLightShare({ account, running: async () => {
    const reply = await fetch(origin + '/api/status/recent', { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4500) }).catch(() => null)
    return reply?.ok ? (await reply.json()).running === true : false
  } })
  lightShare.start()
  const stageLight = createStageLight({ origin, account })
  stageLight.start()
  w.once('closed', () => { removeAccountIpc(); playDelivery.close(); liveShare.close(); panelShare.close(); lightShare.close(); stageLight.close() })
  contents.setWindowOpenHandler(({ url, referrer, postBody }) => {
    if (sameOrigin(contents.getURL(), origin) && (!referrer?.url || sameOrigin(referrer.url, origin))) {
      if (isNy27AdminLink(url)) {
        if (!postBody) void openNy27(w).catch(() => {})
      } else {
        void openLink(url).catch(() => {})
      }
    }
    return { action: 'deny' }
  })
  ipcMain.on('caption-palette', (e, color, symbolColor) => {
    const hex = /^#[\da-f]{6}$/i
    if (onWindows && !w.isDestroyed() && e.sender === contents && e.senderFrame === contents.mainFrame &&
        sameOrigin(e.senderFrame.url, origin) && typeof color === 'string' && hex.test(color) &&
        typeof symbolColor === 'string' && hex.test(symbolColor)) {
      w.setTitleBarOverlay({ color, symbolColor, height: captionHeight })
    }
  })
  const caption = onWindows ? fs.readFileSync(path.join(__dirname, 'caption.css'), 'utf8') : ''
  if (onWindows) contents.on('dom-ready', () => { void contents.insertCSS(caption).catch(() => {}) })
  w.on('closed', () => { mainWindow = undefined; app.quit() })
  void bridge.done.then(() => {
    if (!closing && !w.isDestroyed()) {
      dialog.showErrorBox(title, 'Локальный мост завершился. Перезапусти приложение.\nThe local bridge stopped.')
      app.quit()
    }
  })
  await w.loadURL(origin + '/')
  if (!closing && !w.isDestroyed()) w.show()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  if (onWindows) app.setAppUserModelId('studio.ozl.dmx')
  app.on('second-instance', focusMain)
  app.on('activate', focusMain)
  app.on('before-quit', e => {
    closing = true
    ny27OrdersControl?.close()
    if (!bridge || allowQuit) return
    e.preventDefault()
    void bridge.close().finally(() => { if (!allowQuit) { allowQuit = true; app.quit() } })
  })
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch(error => {
    if (!closing) dialog.showErrorBox(title, 'Не удалось открыть локальный мост / Local bridge startup failed:\n' + error.message)
    app.quit()
  })
}
