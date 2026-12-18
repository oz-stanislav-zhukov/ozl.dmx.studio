'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
const { NY27_ORIGIN } = require('../ny27.cjs')
const { createNy27AdminVault, storageName, validNy27AdminKey } = require('../ny27-admin-vault.cjs')
const { channels, cookieName, loginPath, logoutPath, registerNy27AdminIpc,
  createNy27AdminSession, createNy27AdminAccess } = require('../ny27-admin-access.cjs')

const sample = () => randomBytes(32).toString('base64url')

function fixtureCrypto() {
  const wrapping = randomBytes(32)
  return {
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(raw) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', wrapping, iv)
      const value = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), value])
    },
    async decryptStringAsync(buf) {
      const cipher = createDecipheriv('aes-256-gcm', wrapping, buf.subarray(0, 12))
      cipher.setAuthTag(buf.subarray(12, 28))
      return { result: Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString('utf8') }
    },
  }
}

test('only a canonical 32-byte base64url key is accepted', () => {
  assert(validNy27AdminKey(sample()))
  for (const candidate of ['', null, 'A'.repeat(42) + 'B', 'A'.repeat(44), 'A'.repeat(43) + '=',
    'https://ny27.ozliginus.com/admin', 'A'.repeat(42) + '+', ' ' + sample(), { token: sample() }]) {
    assert.equal(validNy27AdminKey(candidate), false)
  }
})

test('protected stage is atomic, never plaintext; unavailable crypto and tampered files fail closed', async t => {
  const root = await fs.realpath(os.tmpdir())
  const dir = await fs.mkdtemp(path.join(root, 'ozl-ny27-vault-'))
  t.after(async () => {
    const verified = await fs.realpath(dir)
    assert.equal(path.dirname(verified), root)
    assert(/^ozl-ny27-vault-[a-z0-9]+$/i.test(path.basename(verified)))
    await fs.rm(verified, { recursive: true, force: true })
  })
  const key = sample()
  const vault = createNy27AdminVault(dir, fixtureCrypto())
  assert.equal(await vault.read(), null)
  const prepared = await vault.prepare(key)
  assert.equal(await vault.exists(), false)
  const staged = await fs.readdir(dir)
  assert.equal(staged.length, 1)
  assert(!((await fs.readFile(path.join(dir, staged[0]))).includes(Buffer.from(key))))
  await prepared.commit()
  await prepared.discard()
  assert(await vault.read() === key, 'only native vault can read the protected key')
  const pending = await vault.prepare(sample())
  await pending.discard()
  assert(await vault.read() === key, 'aborted replacement keeps the old saved key')
  await fs.writeFile(path.join(dir, storageName), Buffer.alloc(5000))
  await assert.rejects(vault.read(), /Invalid NY27 key file/)
  const noCrypto = createNy27AdminVault(dir, { isAsyncEncryptionAvailable: async () => false })
  await assert.rejects(noCrypto.prepare(key), /unavailable/)
  await assert.rejects(noCrypto.read(), /unavailable/)
  await noCrypto.clear()
  assert.equal(await noCrypto.exists(), false)
})

test('IPC is exactly bound to the trusted top frame, fixed actions, and bounded arguments', async () => {
  const handlers = new Map()
  const contents = { mainFrame: { url: 'http://127.0.0.1:17835/' } }
  const event = { sender: contents, senderFrame: contents.mainFrame }
  const ipc = { handle: (name, cb) => handlers.set(name, cb), removeHandler: name => handlers.delete(name) }
  const statements = []
  let closing = false
  const off = registerNy27AdminIpc(ipc, contents, 'http://127.0.0.1:17835',
    { get: () => ({ saved: false }), save: () => ({ code: 'signed-in' }), clear: () => ({ code: 'removed' }) },
    { closing: () => closing, signedIn: () => statements.push('saved'), cleared: () => statements.push('removed') })
  assert.deepEqual([...handlers.keys()], Object.values(channels))
  assert.deepEqual(handlers.get(channels.get)(event), { saved: false })
  assert.throws(() => handlers.get(channels.get)({ ...event, sender: {} }), /Unavailable/)
  assert.throws(() => handlers.get(channels.get)({ ...event, senderFrame: { ...contents.mainFrame } }), /Unavailable/)
  await assert.rejects(handlers.get(channels.save)(event, { key: sample(), url: 'https://example.invalid' }), /Unavailable/)
  await assert.rejects(handlers.get(channels.save)(event, sample(), 'extra'), /Unavailable/)
  await assert.rejects(handlers.get(channels.clear)(event, 'extra'), /Unavailable/)
  const key = sample()
  assert.deepEqual(await handlers.get(channels.save)(event, key), { code: 'signed-in' })
  assert.deepEqual(await handlers.get(channels.clear)(event), { code: 'removed' })
  assert.deepEqual(statements, ['saved', 'removed'])
  closing = true
  assert.throws(() => handlers.get(channels.get)(event), /Unavailable/)
  off()
  assert.equal(handlers.size, 0)
})

test('only exact host + fixed POST paths; require confirmed new restricted cookie and never clear password', async () => {
  let jar = [], variant = 'good'
  const password = { name: 'ny27_admin', value: 'unrelated' }
  const seen = []
  const valid = n => ({ name: cookieName, value: 'synthetic-session-' + n, hostOnly: true,
    secure: true, httpOnly: true, sameSite: 'strict', expirationDate: Date.now() / 1000 + 3600,
    domain: 'ny27.ozliginus.com', path: '/' })
  const token = sample()
  const session = {
    cookies: {
      get({ name, url }) { assert.equal(url, NY27_ORIGIN + loginPath); return [password, ...jar].filter(c => c.name === name) },
      remove(url, name) {
        assert.equal(url, NY27_ORIGIN + loginPath); assert.equal(name, cookieName); jar = []
      },
    },
    async fetch(url, req) {
      assert.equal(req.method, 'POST')
      assert.equal(req.body, '{}')
      assert.equal(req.headers.Origin, NY27_ORIGIN)
      assert.equal(req.redirect, 'error')
      assert.equal(req.credentials, 'include')
      assert(req.signal instanceof AbortSignal)
      let response
      if (url === NY27_ORIGIN + loginPath) {
        assert(req.headers.Authorization === 'Bearer ' + token)
        seen.push('login')
        if (variant === 'good') {
          jar = [valid(1)]
          response = Response.json({ ok: true, scope: 'orders' })
        } else if (variant === 'wrong-cookie') {
          jar = [{ ...valid(2), httpOnly: false }]
          response = Response.json({ ok: true, scope: 'orders' })
        } else if (variant === 'oversize') {
          jar = [valid(3)]
          response = Response.json({ ok: true, scope: 'orders', extra: 'x'.repeat(550) })
        } else if (variant === 'rejected') {
          response = Response.json({ error: 'secret-looking error not delivered' }, { status: 401 })
        } else {
          response = Response.json({ ok: true, scope: 'orders' })
        }
      } else {
        assert.equal(url, NY27_ORIGIN + logoutPath)
        assert.equal(req.headers.Authorization, undefined)
        seen.push('logout')
        response = new Response(null, { status: 204 })
      }
      Object.defineProperty(response, 'url', { value: url })
      return response
    },
  }
  assert.throws(() => createNy27AdminSession(session, 'https://ny27.ozliginus.com.attacker.invalid'), /Unsupported/)
  const admin = createNy27AdminSession(session)
  assert.equal(await admin.signIn(token), 'signed-in')
  assert(await admin.hasSession())
  variant = 'rejected'
  assert.equal(await admin.signIn(token), 'rejected')
  assert(await admin.hasSession())
  variant = 'wrong-cookie'
  assert.equal(await admin.signIn(token), 'protocol-error')
  assert(!(await admin.hasSession()))
  variant = 'oversize'
  assert.equal(await admin.signIn(token), 'protocol-error')
  assert(!(await admin.hasSession()))
  variant = 'good'
  assert.equal(await admin.signIn(token), 'signed-in')
  assert.equal(await admin.signOut(), 'removed')
  assert.deepEqual(seen, ['login', 'login', 'login', 'login', 'login', 'logout'])
})

test('saving is explicit, rejected keys never replace the previous key, and clear cannot silently reauthorize', async () => {
  let saved, mode = 'rejected', attempts = 0, active = false
  const key = sample()
  const vault = {
    available: () => true, exists: async () => !!saved, read: async () => saved,
    prepare: async supplied => ({ commit: async () => { saved = supplied }, discard: async () => {} }),
    clear: async () => { saved = undefined },
  }
  const ctx = createNy27AdminAccess(vault, () => ({
    signIn: async supplied => { assert(validNy27AdminKey(supplied)); attempts++; active = mode === 'signed-in'; return mode },
    signOut: async () => { active = false; return 'removed-local' },
    hasSession: async () => active,
  }))
  assert.deepEqual(await ctx.get(), { saved: false, available: true, code: 'idle' })
  assert.equal(attempts, 0)
  assert.equal((await ctx.save(key)).code, 'rejected')
  assert(!saved)
  mode = 'signed-in'
  assert.equal((await ctx.save(key)).code, 'signed-in')
  assert(saved === key)
  const previous = attempts
  assert.equal((await ctx.authorizeStored()).code, 'signed-in')
  assert.equal(attempts, previous)
  mode = 'rejected'
  assert.equal((await ctx.save(sample())).code, 'rejected')
  assert(saved === key)
  assert.equal((await ctx.clear()).code, 'removed-local')
  assert.equal((await ctx.authorizeStored()).saved, false)
  assert.equal(attempts, previous + 1)
})
