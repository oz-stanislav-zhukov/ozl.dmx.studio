'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')

// Sign-ins and data keys of every account on this computer rest in the system's
// protected storage. An undo copy is already sealed with its account's key.
function createAccountStore(profile, safeStorage) {
  const file = path.join(profile, 'studio-account.bin'), oldUndo = path.join(profile, 'studio-account-undo.bin')
  const undo = login => path.join(profile, 'studio-account-undo-' + createHash('sha256').update(login).digest('hex').slice(0, 16) + '.bin')
  let last = Promise.resolve()
  async function write(target, data) {
    const temp = target + '.tmp'
    await fs.writeFile(temp, data, { mode: 0o600 })
    await fs.rename(temp, target)
  }
  const missing = error => { if (error.code === 'ENOENT') return null; throw error }
  return {
    async available() { try { return await safeStorage.isAsyncEncryptionAvailable() === true } catch { return false } },
    // { active, player, light, list }: who is signed in, who plays, who runs the light, all accounts.
    async load() {
      const data = await fs.readFile(file).catch(missing)
      let value
      try { value = data && JSON.parse((await safeStorage.decryptStringAsync(data)).result) } catch {}
      if (Array.isArray(value?.list)) {
        if (safeStorage.outdated?.(data)) await this.save(value).catch(() => {})
        return value
      }
      if (!value?.login) return { active: null, player: null, list: [] }
      // Before 0.6.62 there was one account.
      await fs.rename(oldUndo, undo(value.login)).catch(missing)
      return { active: value.login, player: value.login, list: [value] }
    },
    // One write at a time: deliveries and the window both save.
    save(value) {
      const text = JSON.stringify(value)
      const next = last.then(async () => value.list.length ? write(file, await safeStorage.encryptStringAsync(text)) : fs.rm(file, { force: true }))
      last = next.catch(() => {})
      return next
    },
    undo: {
      async info(login) { return (await fs.stat(undo(login)).catch(missing))?.mtimeMs ?? null },
      read: async login => (await fs.readFile(undo(login)).catch(missing))?.toString('ascii') ?? null,
      write: (login, data) => write(undo(login), data),
      drop: login => fs.rm(undo(login), { force: true }),
    },
  }
}

module.exports = { createAccountStore }
