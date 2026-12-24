'use strict'

// macOS ties its keychain entry to the signature of the app. Studio is signed
// ad hoc, so after every update the Mac asks for a password, and a refusal
// made signing in fail with a correct password (2026-12-24). There the account
// file is sealed with a key of its own, readable by this Mac user only.
const fs = require('node:fs/promises')
const path = require('node:path')
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')

const magic = Buffer.from('OZLKEY1\0', 'latin1')

function createFileSeal(profile, old) {
  const file = path.join(profile, 'studio-account.key')
  async function key(make) {
    try {
      const value = await fs.readFile(file)
      if (value.length === 32) return value
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (!make) throw Error('no key')
    const value = randomBytes(32)
    await fs.writeFile(file, value, { mode: 0o600 })
    return value
  }
  return {
    // Never asks the keychain: that alone brings up its window.
    isAsyncEncryptionAvailable: async () => true,
    outdated: data => !data.subarray(0, magic.length).equals(magic),
    async encryptStringAsync(text) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', await key(true), iv)
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return Buffer.concat([magic, iv, cipher.getAuthTag(), body])
    },
    // A file of an older version is read through the keychain once.
    async decryptStringAsync(data) {
      if (!data.subarray(0, magic.length).equals(magic)) return old.decryptStringAsync(data)
      const at = magic.length, open = createDecipheriv('aes-256-gcm', await key(false), data.subarray(at, at + 12))
      open.setAuthTag(data.subarray(at + 12, at + 28))
      return { result: Buffer.concat([open.update(data.subarray(at + 28)), open.final()]).toString('utf8') }
    },
  }
}

module.exports = { createFileSeal }
