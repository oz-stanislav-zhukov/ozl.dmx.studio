'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomBytes } = require('node:crypto')

const storageName = 'ny27-studio-admin.dpapi'
const magic = Buffer.from('OZL-NY27-ADMIN\x00\x01', 'ascii')
const maxFile = 4096

function validNy27AdminKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false
  const bytes = Buffer.from(value, 'base64url')
  try {
    return bytes.length === 32 && bytes.toString('base64url') === value
  } finally {
    bytes.fill(0)
  }
}

function createNy27AdminVault(profile, safeStorage) {
  if (!path.isAbsolute(profile)) throw Error('An absolute Studio profile is required.')
  const file = path.join(profile, storageName)
  const available = async () => {
    try { return await safeStorage?.isAsyncEncryptionAvailable() === true } catch { return false }
  }
  const requireEncryption = async () => {
    if (!(await available())) throw Error('Windows protected storage is unavailable.')
  }
  async function remove(target) {
    try { await fs.unlink(target) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  async function exists() {
    try { await fs.lstat(file); return true } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
  }
  async function read() {
    await requireEncryption()
    let info
    try { info = await fs.lstat(file) } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    if (!info.isFile() || info.size <= magic.length || info.size > maxFile) throw Error('Invalid NY27 key file.')
    const handle = await fs.open(file, 'r')
    const buffer = Buffer.alloc(maxFile + 1)
    try {
      const opened = await handle.stat()
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      if (!opened.isFile() || bytesRead !== opened.size || bytesRead !== info.size ||
          !buffer.subarray(0, magic.length).equals(magic)) throw Error('Invalid NY27 key file.')
      const { result: key } = await safeStorage.decryptStringAsync(buffer.subarray(magic.length, bytesRead))
      if (!validNy27AdminKey(key)) throw Error('Invalid NY27 key file.')
      return key
    } finally {
      buffer.fill(0)
      await handle.close()
    }
  }
  async function prepare(key) {
    await requireEncryption()
    if (!validNy27AdminKey(key)) throw Error('Invalid NY27 key.')
    const encrypted = await safeStorage.encryptStringAsync(key)
    if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length + magic.length > maxFile) {
      throw Error('Invalid protected key.')
    }
    const temp = file + '.' + randomBytes(8).toString('hex') + '.tmp'
    const payload = Buffer.concat([magic, encrypted])
    let handle
    try {
      handle = await fs.open(temp, 'wx', 0o600)
      try {
        await handle.writeFile(payload)
        await handle.sync()
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (handle) await remove(temp).catch(() => {})
      throw error
    } finally {
      payload.fill(0)
      encrypted.fill(0)
    }
    return {
      commit: () => fs.rename(temp, file),
      discard: () => remove(temp),
    }
  }
  return { available, exists, read, prepare, clear: () => remove(file) }
}

module.exports = { createNy27AdminVault, validNy27AdminKey, storageName }
