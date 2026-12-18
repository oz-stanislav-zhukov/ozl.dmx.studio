'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { isLocalPublisherFrame } = require('./ny27-now-playing.cjs')

const storageName = 'ny27-now-playing-publisher.dpapi'
const magic = Buffer.from('OZL-NY27-NOW-PLAYING\x00\x01', 'ascii')
const cap = 4096
const channels = Object.freeze({
  get: 'ny27-now-playing-key:get',
  save: 'ny27-now-playing-key:save',
  clear: 'ny27-now-playing-key:clear',
})

function validPublisherKey(value) {
  return typeof value === 'string' && value.length >= 43 && value.length <= 128 && !/[^A-Za-z0-9_-]/.test(value)
}

function createPublisherKeyVault(profile, safeStorage) {
  if (!path.isAbsolute(profile)) throw Error('An absolute Studio profile is required.')
  const file = path.join(profile, storageName)
  async function available() {
    try { return (await safeStorage?.isAsyncEncryptionAvailable()) === true } catch { return false }
  }
  async function requireEncryption() {
    if (!(await available())) throw Error('Windows protected storage is unavailable.')
  }
  async function remove(target) {
    try { await fs.unlink(target) } catch (err) { if (err.code !== 'ENOENT') throw err }
  }
  async function exists() {
    try { await fs.lstat(file); return true } catch (err) {
      if (err.code !== 'ENOENT') throw err
      return false
    }
  }
  async function read() {
    let info
    try { info = await fs.lstat(file) } catch (err) {
      if (err.code === 'ENOENT') return null
      throw err
    }
    await requireEncryption()
    if (!info.isFile() || info.size <= magic.length || info.size > cap) throw Error('Invalid local publisher key file.')
    const handle = await fs.open(file, 'r')
    const data = Buffer.alloc(cap + 1)
    try {
      const actual = await handle.stat()
      const { bytesRead } = await handle.read(data, 0, data.length, 0)
      if (!actual.isFile() || bytesRead !== actual.size || bytesRead !== info.size ||
          !data.subarray(0, magic.length).equals(magic)) throw Error('Invalid local publisher key file.')
      const { result } = await safeStorage.decryptStringAsync(data.subarray(magic.length, bytesRead))
      if (!validPublisherKey(result)) throw Error('Invalid local publisher key file.')
      return result
    } finally {
      data.fill(0)
      await handle.close()
    }
  }
  async function prepare(key) {
    await requireEncryption()
    if (!validPublisherKey(key)) throw Error('Invalid local publisher key.')
    const encrypted = await safeStorage.encryptStringAsync(key)
    if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length + magic.length > cap) {
      if (Buffer.isBuffer(encrypted)) encrypted.fill(0)
      throw Error('Invalid protected publisher key.')
    }
    const temp = file + '.' + randomBytes(8).toString('hex') + '.tmp'
    const data = Buffer.concat([magic, encrypted])
    let handle
    try {
      handle = await fs.open(temp, 'wx', 0o600)
      try {
        await handle.writeFile(data)
        await handle.sync()
      } finally { await handle.close() }
    } catch (err) {
      if (handle) await remove(temp).catch(() => {})
      throw err
    } finally {
      encrypted.fill(0)
      data.fill(0)
    }
    return { commit: () => fs.rename(temp, file), discard: () => remove(temp) }
  }
  return { available, exists, read, prepare, clear: () => remove(file) }
}

async function loadPublisherKey(vault, explicit) {
  if (!vault) return { code: 'idle' }
  if (explicit) {
    return validPublisherKey(explicit.NY27_NOW_PLAYING_TOKEN)
      ? { launch: explicit, code: 'environment' } : { code: 'invalid-key' }
  }
  try {
    if (!(await vault.available())) return { code: 'storage-unavailable' }
    const key = await vault.read()
    return key ? { launch: { NY27_NOW_PLAYING_TOKEN: key }, code: 'saved' } : { code: 'idle' }
  } catch {
    return { code: 'storage-error' }
  }
}

function createPublisherKeyControl(vault, runtime, bootCode, history) {
  let code = bootCode, busy = false, blocked = false, restart = false
  let queue = Promise.resolve()
  // Key changes and the normal publish switch share one ordering boundary.
  // An enable issued first cannot race a confirmed pause/removal.
  function serialized(work) {
    const result = queue.then(work)
    queue = result.catch(() => {})
    return result
  }
  async function editor(override = busy ? 'busy' : code) {
    let saved = false
    let available = false
    try {
      available = await vault.available()
      saved = await vault.exists()
    } catch { return { saved, available, code: 'storage-error' } }
    return { saved, available, code: override }
  }
  function hiddenReport(accepted) {
    return { accepted, report: { configured: false, enabled: false, state: restart ? 'restart-required' : 'not-configured' } }
  }
  async function pauseOne(control) {
    try {
      const current = await control.get()
      if (current.accepted !== true) return false
      if (current.report.enabled === false) return true
      const stopped = await control.set(false)
      return stopped.accepted === true && stopped.report.enabled === false
    } catch { return false }
  }
  async function pause() {
    // Replacing the shared key must never resume or silently keep either publisher.
    const stopped = await Promise.all([pauseOne(runtime), ...(history ? [pauseOne(history)] : [])])
    return stopped.every(Boolean)
  }
  function exclusive(change) {
    if (busy) return editor('busy')
    busy = true
    return serialized(async () => {
      try { code = await change() } catch { code = 'storage-error' }
      finally { busy = false }
      return editor()
    })
  }
  function save(key) {
    if (!validPublisherKey(key)) return editor('invalid-key')
    return exclusive(async () => {
      if (!(await vault.available())) return 'storage-unavailable'
      const staged = await vault.prepare(key)
      try {
        if (!(await pause())) return 'pause-unconfirmed'
        await staged.commit()
        blocked = true
        restart = true
        return 'restart-required'
      } finally { await staged.discard().catch(() => {}) }
    })
  }
  function clear() {
    return exclusive(async () => {
      if (!(await pause())) return 'pause-unconfirmed'
      await vault.clear()
      blocked = true
      restart = false
      return 'removed'
    })
  }
  return {
    editor, save, clear,
    publishing: () => serialized(() => blocked ? hiddenReport(true) : runtime.get()),
    setPublishing: enabled => serialized(() => blocked ? hiddenReport(!enabled) : runtime.set(enabled)),
    historyStatus: () => serialized(() => blocked || !history ? hiddenReport(true) : history.get()),
    setHistory: enabled => serialized(() => blocked || !history ? hiddenReport(!enabled) : history.set(enabled)),
  }
}

function registerPublisherKeyIpc(ipc, contents, origin, control, closing = () => false) {
  const trusted = event => !closing() && isLocalPublisherFrame(event, contents, origin)
  ipc.handle(channels.get, (event, ...args) => {
    if (!trusted(event) || args.length) throw Error('Unavailable.')
    return control.editor()
  })
  ipc.handle(channels.save, (event, ...args) => {
    if (!trusted(event) || args.length !== 1 || !validPublisherKey(args[0])) throw Error('Unavailable.')
    return control.save(args[0])
  })
  ipc.handle(channels.clear, (event, ...args) => {
    if (!trusted(event) || args.length) throw Error('Unavailable.')
    return control.clear()
  })
  return () => { for (const channel of Object.values(channels)) ipc.removeHandler(channel) }
}

module.exports = { validPublisherKey, createPublisherKeyVault, loadPublisherKey, createPublisherKeyControl,
  registerPublisherKeyIpc, channels, storageName }
