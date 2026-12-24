'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { pathToFileURL } = require('node:url')
const { createStudioAccount } = require('../studio-account.cjs')
const { createAccountRemote } = require('../studio-account-remote.cjs')
const { createAccountSsh, inspect } = require('../studio-account-ssh.cjs')
const { createAccountStore } = require('../studio-account-store.cjs')
const { createDocument } = require('../studio-account-document.cjs')

const server = name => import(pathToFileURL(path.join(__dirname, '../../server', name)))
const mask = data => Buffer.from(data.map(byte => byte ^ 90))
const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async text => mask(Buffer.from(text)),
  decryptStringAsync: async data => ({ result: mask(data).toString() }),
}
const show = name => ({ patch: [{ profile: name }], outputs: [] })

async function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-sync-'))
  const { createApp } = await server('app.js'), { addInvite } = await server('invite.js')
  const app = createApp({ directory: path.join(root, 'server') })
  await new Promise(done => app.server.listen(0, '127.0.0.1', done))
  t.after(async () => { app.server.closeAllConnections(); await app.close(); fs.rmSync(root, { recursive: true, force: true }) })
  const origin = 'http://127.0.0.1:' + app.server.address().port
  function computer(name, { key, admin, withNy27 = true } = {}) {
    const profile = path.join(root, name), home = path.join(root, name + '-home')
    fs.mkdirSync(profile); fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
    if (key) fs.copyFileSync(key, path.join(home, '.ssh', 'id_ed25519'))
    const exec = async (file, args) => {
      // The console lets in only a computer that has a key of its own.
      if (file === 'ssh' && args.at(-1) === 'true') return { ok: !!key, stdout: '', stderr: '' }
      if (file === 'ssh') return { ok: true, stdout: 'identityfile ~/.ssh/id_ed25519\n', stderr: '' }
      if (args[0] === '-F') return { ok: true, stdout: '# Host\n10.0.0.2 ssh-ed25519 AAAA\n', stderr: '' }
      try { execFileSync(file, args, { stdio: 'ignore' }); return { ok: true, stdout: '', stderr: '' } } catch { return { ok: false, stdout: '', stderr: '' } }
    }
    const stored = { admin }, ssh = createAccountSsh(profile, { exec, home })
    const keys = withNy27 ? { admin: { read: async () => stored.admin ?? null, save: async value => { stored.admin = value; return 'signed-in' } } } : {}
    const document = createDocument({ version: 'test', readConnection: () => ({ host: '10.0.0.2', user: 'root', webAddress: 'local' }),
      connectionKeys: ['host', 'user'], keys, ssh })
    const call = createStudioAccount({ store: createAccountStore(profile, safeStorage), remote: createAccountRemote({ origin }), document, ssh, device: name })
    return { call, stored, profile, reopen: () => createStudioAccount({ store: createAccountStore(profile, safeStorage), remote: createAccountRemote({ origin }), document, ssh, device: name }) }
  }
  return { app, root, computer, invite: () => addInvite(app.db) }
}

test('settings, keys and SSH move to another computer; the server sees only ciphertext', async t => {
  const { app, root, computer, invite } = await world(t)
  const key = path.join(root, 'key')
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'opensesame', '-f', key])
  const pc = computer('PC', { key, admin: 'SECRET-ADMIN' }), mac = computer('Mac', { withNy27: false }), third = computer('Third')

  const made = await pc.call('register', { login: 'Oz', password: 'long enough', invite: invite() })
  assert.equal(made.ok, true, made.code)
  const sent = await pc.call('upload', { local: { 'ozldmx.binds': '[1]' }, show: show('MyShow') })
  assert.deepEqual(sent.parts, { show: true, ssh: true, ny27: true })
  const raw = JSON.stringify(app.db.prepare('SELECT * FROM snapshots').all()) + JSON.stringify(app.db.prepare('SELECT * FROM accounts').all())
  for (const secret of ['SECRET-ADMIN', 'ozldmx', 'MyShow', 'OPENSSH', 'long enough']) assert.equal(raw.includes(secret), false)

  assert.equal((await mac.call('login', { login: 'oz', password: 'wrong one' })).code, 'wrong-password')
  assert.equal((await mac.call('login', { login: 'oz', password: 'long enough' })).ok, true)
  // A device that has not loaded the latest version must ask first.
  assert.ok((await mac.call('upload', { local: {}, show: null })).conflict)
  const got = await mac.call('download', { id: sent.snapshots[0].id, local: { 'ozldmx.binds': '[old]' }, show: null })
  assert.deepEqual([got.local, got.show, got.connection], [{ 'ozldmx.binds': '[1]' }, show('MyShow'), { host: '10.0.0.2', user: 'root' }])
  assert.equal(JSON.stringify(got).includes('SECRET'), false)
  assert.equal(got.keys.ssh, 'locked')
  assert.equal(fs.existsSync(path.join(mac.profile, 'numark_ssh_key')), false)
  // A computer whose own key opens the console is not asked about another one.
  const ownKey = path.join(root, 'own-key')
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', ownKey])
  const friend = computer('Friend', { key: ownKey, withNy27: false })
  assert.equal((await friend.call('login', { login: 'oz', password: 'long enough' })).ok, true)
  assert.equal((await friend.call('download', { id: sent.snapshots[0].id, local: {}, show: null })).keys.ssh, 'same')
  assert.equal(fs.existsSync(path.join(friend.profile, 'numark_ssh_key.locked')), false)
  assert.equal((await mac.call('unlockSsh', { passphrase: 'nope' })).code, 'wrong-passphrase')
  assert.equal((await mac.call('unlockSsh', { passphrase: 'opensesame' })).ok, true)
  const ready = inspect(fs.readFileSync(path.join(mac.profile, 'numark_ssh_key'), 'utf8'))
  assert.deepEqual([ready.locked, ready.id], [false, inspect(fs.readFileSync(key, 'utf8')).id])

  // Mac has no NY27 keys and is offline from the console: both are carried over.
  const again = await mac.call('upload', { local: { 'ozldmx.binds': '[2]' }, show: null })
  assert.equal(again.parts.ny27 && again.parts.show, true)
  await third.call('login', { login: 'oz', password: 'long enough' })
  await third.call('download', { id: again.snapshots[0].id, local: {}, show: null })
  assert.equal(third.stored.admin, 'SECRET-ADMIN')

  const back = await mac.call('undo', { local: {}, show: null })
  assert.deepEqual(back.local, { 'ozldmx.binds': '[old]' })
})

test('the recovery code opens old snapshots under a new password', async t => {
  const { computer, invite } = await world(t)
  const pc = computer('PC'), other = computer('New')
  const { recovery } = await pc.call('register', { login: 'oz', password: 'first password', invite: invite() })
  const { snapshots } = await pc.call('upload', { local: { 'ozldmx.a': '1' }, show: null })
  assert.equal((await other.call('recover', { login: 'oz', recovery: 'AAAA', password: 'second password' })).code, 'wrong-recovery')
  assert.equal((await other.call('recover', { login: 'oz', recovery: recovery.toLowerCase(), password: 'second password' })).ok, true)
  assert.deepEqual((await other.call('download', { id: snapshots[0].id, local: {}, show: null })).local, { 'ozldmx.a': '1' })
  assert.equal((await pc.call('state', {})).signedIn, false)
  assert.equal((await other.call('password', { old: 'second password', password: 'third password' })).ok, true)
  assert.equal((await pc.call('login', { login: 'oz', password: 'second password' })).code, 'wrong-password')
  assert.equal((await pc.call('login', { login: 'oz', password: 'third password' })).ok, true)
})

test('large settings and an avatar travel in pieces the site accepts', async t => {
  const { app, computer, invite } = await world(t)
  let largest = 0
  app.server.prependListener('request', req => { largest = Math.max(largest, Number(req.headers['content-length'] ?? 0)) })
  const pc = computer('PC')
  await pc.call('register', { login: 'oz', password: 'long enough', invite: invite() })
  const local = { 'ozldmx.big': require('node:crypto').randomBytes(150_000).toString('base64') }
  const { snapshots } = await pc.call('upload', { local, show: null })
  assert.deepEqual((await pc.call('download', { id: snapshots[0].id, local: {}, show: null })).local, local)
  const picture = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(50_000, 7)]).toString('base64')
  assert.equal((await pc.call('profile', { nick: 'Оз', avatar: 'data:image/jpeg;base64,' + picture })).profile.nick, 'Оз')
  assert.ok(largest > 4000 && largest < 12_000, String(largest))
})

test('two accounts live on one computer: switching loads nothing, the player is chosen apart', async t => {
  const { computer, invite, app } = await world(t)
  const pc = computer('PC'), mine = { local: { 'ozldmx.a': 'oz' }, show: null }
  await pc.call('register', { login: 'oz', password: 'long enough', invite: invite() })
  const { snapshots } = await pc.call('upload', mine)
  await pc.call('register', { login: 'friend', password: 'long enough', invite: invite() })
  const marks = async () => (await pc.call('state', {})).accounts.map(row => [row.login, row.active, row.player])
  assert.deepEqual(await marks(), [['oz', false, true], ['friend', true, false]])
  await pc.call('share', { on: true })
  assert.equal(await pc.call.recording(), 'oz')
  let told = 0
  pc.call.playerChanged = () => { told++ }
  await pc.call('player', { login: 'friend' })
  assert.equal((await pc.call('switch', { login: 'oz' })).ok, true)
  assert.deepEqual([await marks(), told], [[['oz', true, false], ['friend', false, true]], 1])
  await pc.call.sendLive('friend', [{ title: 'One', artist: '' }])
  assert.ok((await pc.call('upload', mine)).conflict, 'asks before replacing the version of the other account')
  assert.deepEqual((await pc.call('download', { id: snapshots[0].id, ...mine })).local, mine.local)
  assert.ok((await pc.call('state', {})).undo)
  await pc.call('switch', { login: 'friend' })
  assert.equal((await pc.call('state', {})).undo, null, 'undo belongs to its account')
  await pc.call('light', { login: 'friend' })
  assert.equal(await pc.call.lighting(), 'friend')
  await pc.call('light', { login: 'friend' })
  assert.equal(await pc.call.lighting(), null, 'a second click takes the mark off')
  await pc.call('light', { login: 'friend' })
  await pc.call.sendLight('friend', true)
  // The switch over the avatar silences this computer only, and stays here.
  pc.call.playerChanged = () => { told++ }
  assert.deepEqual([(await pc.call('state', {})).share, (await pc.call('share', { on: false })).share, told], [true, false, 2])
  assert.deepEqual([await pc.call.recording(), await pc.call.lighting(), (await pc.call('state', {})).share], [null, null, false])
  assert.equal((await pc.call('share', { on: 'no' })).ok, false)
  const again = createStudioAccount({ store: createAccountStore(pc.profile, safeStorage), remote: async () => ({}), document: {}, ssh: {} })
  assert.equal(await again.recording(), null, 'remembered on this computer')
  await pc.call('share', { on: true })
  assert.deepEqual([await pc.call.recording(), await pc.call.lighting()], ['friend', 'friend'])
  // Signing out touches one account only, and the player falls back.
  await pc.call('logout', {})
  assert.deepEqual([(await pc.call('state', {})).signedIn, await marks(), await pc.call.recording()], [false, [['oz', false, true]], 'oz'])
  assert.equal(await pc.call.lighting(), null)
  await pc.call('switch', { login: 'oz' })
  assert.equal((await pc.call('state', {})).login, 'oz')
  app.db.exec('DELETE FROM devices')
  assert.deepEqual([(await pc.call('state', {})).signedIn, await marks()], [false, []])
})

test('the single account of an older version is kept', async t => {
  const { computer, invite } = await world(t)
  const pc = computer('PC')
  await pc.call('register', { login: 'oz', password: 'long enough', invite: invite() })
  const file = path.join(pc.profile, 'studio-account.bin')
  fs.writeFileSync(file, mask(Buffer.from(JSON.stringify(JSON.parse(mask(fs.readFileSync(file)).toString()).list[0]))))
  const store = createAccountStore(pc.profile, safeStorage), book = await store.load()
  assert.deepEqual([book.active, book.player, book.list.length], ['oz', 'oz', 1])
})

test('on a Mac a refused keychain does not stop signing in', async t => {
  const { createFileSeal } = require('../studio-account-seal.cjs')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-seal-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const file = path.join(profile, 'studio-account.bin'), row = { login: 'oz', token: 'secret-token' }
  const book = { active: 'oz', player: 'oz', list: [row] }
  let asked = 0
  const refused = { decryptStringAsync: async () => { asked++; throw Error('denied') }, encryptStringAsync: async () => { asked++; throw Error('denied') } }
  fs.writeFileSync(file, 'from the keychain')
  const store = createAccountStore(profile, createFileSeal(profile, refused))
  assert.deepEqual([(await store.load()).list, await store.available()], [[], true])
  await store.save(book)
  assert.equal(fs.readFileSync(file).includes('secret-token'), false)
  assert.deepEqual([await createAccountStore(profile, createFileSeal(profile, refused)).load(), asked], [book, 1])
  // Allowed once, the old file moves to the new seal.
  fs.writeFileSync(file, 'from the keychain')
  const allowed = { decryptStringAsync: async () => ({ result: JSON.stringify(book) }) }
  assert.deepEqual(await createAccountStore(profile, createFileSeal(profile, allowed)).load(), book)
  assert.deepEqual(await createAccountStore(profile, createFileSeal(profile, refused)).load(), book)
})

test('activity reaches the account and the recording switch stops it', async t => {
  const { computer, invite } = await world(t)
  const pc = computer('PC'), now = Date.now(), id = require('node:crypto').randomUUID
  assert.equal(await pc.call.recording(), null)
  await pc.call('register', { login: 'oz', password: 'long enough', invite: invite() })
  await pc.call('share', { on: true })
  assert.equal(await pc.call.recording(), 'oz')
  const row = { id: id(), set: id(), title: 'One', artist: 'A', startedAt: now - 60_000, endedAt: now, playedMs: 60_000, setMs: 60_000, offset: 300, closed: true }
  await pc.call.sendPlays('oz', [row])
  assert.deepEqual([(await pc.call('activity', {})).stats.plays, (await pc.call('activity', {})).plays[0].title], [1, 'One'])
  await assert.rejects(pc.call.sendPlays('friend', [row]))
  assert.equal((await pc.call('profile', { record: false, open: true })).profile.open, true)
  assert.equal(await pc.call.recording(), null)
  await pc.call.sendPlays('oz', [row])
})

test('every launch starts with nothing going to the site', async t => {
  const { computer, invite } = await world(t)
  const streams = async call => { const { share, stageLight, stageSound } = await call('state', {}); return [share, stageLight, stageSound] }
  const pc = computer('PC')
  await pc.call('register', { login: 'oz', password: 'long enough', invite: invite() })
  assert.deepEqual(await streams(pc.call), [false, false, false])
  for (const what of ['share', 'stageLight', 'stageSound']) await pc.call(what, { on: true })
  assert.deepEqual(await streams(pc.call), [true, true, true])
  assert.deepEqual(await streams(pc.reopen()), [false, false, false])
})
