'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')

// The sign-in and data key rest in the system's protected storage. The undo
// copy is already sealed with the data key.
function createAccountStore(profile, safeStorage) {
  const session = path.join(profile, 'studio-account.bin'), undo = path.join(profile, 'studio-account-undo.bin')
  async function write(file, data) {
    const temp = file + '.tmp'
    await fs.writeFile(temp, data, { mode: 0o600 })
    await fs.rename(temp, file)
  }
  const missing = error => { if (error.code === 'ENOENT') return null; throw error }
  return {
    async available() { try { return await safeStorage.isAsyncEncryptionAvailable() === true } catch { return false } },
    async load() {
      const data = await fs.readFile(session).catch(missing)
      if (!data) return null
      try { return JSON.parse((await safeStorage.decryptStringAsync(data)).result) } catch { return null }
    },
    async save(value) { await write(session, await safeStorage.encryptStringAsync(JSON.stringify(value))) },
    async clear() { await Promise.all([session, undo].map(file => fs.rm(file, { force: true }))) },
    undo: {
      async info() { return (await fs.stat(undo).catch(missing))?.mtimeMs ?? null },
      read: async () => (await fs.readFile(undo).catch(missing))?.toString('ascii') ?? null,
      write: data => write(undo, data),
    },
  }
}

module.exports = { createAccountStore }
