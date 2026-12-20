'use strict'

// The EngineX access code, kept in the system's protected storage. It belongs to
// one console and is never sent to another one or shown in the interface.
const fs = require('node:fs/promises')
const path = require('node:path')

const CODE = /^[A-Z0-9][A-Z0-9-]{3,31}$/

function createConsoleAccess({ directory, safeStorage }) {
  const file = path.join(directory, 'enginex-access.enc')
  let refused = '' // a wrong code is not sent again: the console locks after a few
  const ready = () => safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')

  async function read() {
    try {
      const saved = JSON.parse(safeStorage.decryptString(await fs.readFile(file)))
      return CODE.test(saved?.code) && typeof saved.host === 'string' ? saved : null
    } catch { return null }
  }
  async function post(base, session, code) {
    const response = await session.fetch(base.origin + '/login', { method: 'POST', credentials: 'include',
      cache: 'no-store', signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: code }).toString() })
    void response.body?.cancel().catch(() => {})
    if (response.status === 401) return 'wrong'
    if (response.status === 429) return 'locked'
    return response.ok ? 'ok' : 'failed'
  }
  // Signs in again by itself after the console forgot this computer.
  async function signIn(base, session, host) {
    const saved = await read()
    if (!saved || saved.host !== host || refused === saved.code) return false
    const result = await post(base, session, saved.code)
    if (result === 'wrong') refused = saved.code
    return result === 'ok'
  }
  async function save(base, session, host, value) {
    const code = String(value).trim().toUpperCase()
    if (!CODE.test(code)) return 'wrong'
    if (!ready()) return 'storage'
    const result = await post(base, session, code).catch(() => 'failed')
    if (result !== 'ok') return result
    const temp = file + '.tmp'
    await fs.writeFile(temp, safeStorage.encryptString(JSON.stringify({ code, host })), { mode: 0o600 })
    await fs.rename(temp, file)
    refused = ''
    return 'ok'
  }
  return { signIn, save, saved: async host => (await read())?.host === host, clear: () => fs.rm(file, { force: true }) }
}

module.exports = { createConsoleAccess }
