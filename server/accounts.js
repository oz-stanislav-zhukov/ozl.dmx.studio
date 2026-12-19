import { transaction } from './db.js'
import * as secret from './secrets.js'
import * as check from './validate.js'
import { Refusal } from './validate.js'

const DEVICES = 12

const profile = row => ({ login: row.login, nick: row.nick, name: row.name, avatar: row.avatar, created: row.created,
  open: row.handle !== null, record: row.record === 1 })

export function createAccounts(db, now) {
  const byLogin = db.prepare('SELECT * FROM accounts WHERE login = ?')
  const byId = db.prepare('SELECT * FROM accounts WHERE id = ?')
  const addDevice = db.prepare('INSERT INTO devices (id, account, token, name, created, seen) VALUES (?, ?, ?, ?, ?, ?)')
  const trim = db.prepare(`DELETE FROM devices WHERE account = ? AND id NOT IN
    (SELECT id FROM devices WHERE account = ? ORDER BY seen DESC, created DESC LIMIT ?)`)

  function admit(account, name) {
    const raw = secret.token(), id = secret.id(), time = now()
    addDevice.run(id, account, secret.sha(raw), name, time, time)
    trim.run(account, account, DEVICES)
    return { token: raw, device: id }
  }
  function credentials(body) {
    return {
      salt: check.bytes(body.salt, 16, 'salt'),
      auth: check.bytes(body.auth, 32, 'auth'),
      wrapped: check.wrapped(body.wrapped, 'key'),
    }
  }

  return {
    salt(body) {
      const login = check.login(body.login)
      return { salt: byLogin.get(login)?.salt ?? secret.decoySalt(login) }
    },

    async register(body) {
      const login = check.login(body.login), device = check.line(body.device, 60, 'device')
      const keys = credentials(body)
      const recoveryAuth = check.bytes(body.recoveryAuth, 32, 'recovery')
      const recoveryWrapped = check.wrapped(body.recoveryWrapped, 'recovery')
      const invite = secret.sha(check.line(secret.cleanInvite(body.invite), 40, 'invite'))
      const auth = await secret.seal(keys.auth), recovery = await secret.seal(recoveryAuth)
      return transaction(db, () => {
        const spent = db.prepare('UPDATE invites SET used = ? WHERE hash = ? AND used IS NULL AND expires > ?').run(now(), invite, now())
        if (!spent.changes) throw new Refusal(403, 'invite')
        if (byLogin.get(login)) throw new Refusal(409, 'login-taken')
        const id = secret.id()
        db.prepare(`INSERT INTO accounts (id, login, created, salt, auth, wrapped, recovery_auth, recovery_wrapped, nick)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, login, now(), keys.salt, auth, keys.wrapped, recovery, recoveryWrapped, login)
        return { ...admit(id, device), profile: profile(byId.get(id)) }
      })
    },

    async login(body) {
      const row = byLogin.get(check.login(body.login)), device = check.line(body.device, 60, 'device')
      const ok = await secret.opens(check.bytes(body.auth, 32, 'auth'), row?.auth ?? secret.decoySeal)
      if (!row || !ok) throw new Refusal(401, 'wrong-password')
      return { ...admit(row.id, device), wrapped: row.wrapped, profile: profile(row) }
    },

    // Step 1 returns the recovery-wrapped key, step 2 sets a new password.
    async recover(body) {
      const row = byLogin.get(check.login(body.login))
      const ok = await secret.opens(check.bytes(body.recoveryAuth, 32, 'recovery'), row?.recovery_auth ?? secret.decoySeal)
      if (!row || !ok) throw new Refusal(401, 'wrong-recovery')
      if (body.auth === undefined) return { wrapped: row.recovery_wrapped }
      const keys = credentials(body), device = check.line(body.device, 60, 'device')
      const auth = await secret.seal(keys.auth)
      return transaction(db, () => {
        db.prepare('UPDATE accounts SET salt = ?, auth = ?, wrapped = ? WHERE id = ?').run(keys.salt, auth, keys.wrapped, row.id)
        db.prepare('DELETE FROM devices WHERE account = ?').run(row.id)
        return { ...admit(row.id, device), profile: profile(byId.get(row.id)) }
      })
    },

    session(raw) {
      const device = raw && db.prepare('SELECT * FROM devices WHERE token = ?').get(secret.sha(raw))
      if (!device) throw new Refusal(401, 'signed-out')
      if (now() - device.seen > 60_000) db.prepare('UPDATE devices SET seen = ? WHERE id = ?').run(now(), device.id)
      return { account: device.account, device: device.id, deviceName: device.name }
    },

    me(session) {
      const devices = db.prepare('SELECT id, name, created, seen FROM devices WHERE account = ? ORDER BY seen DESC').all(session.account)
      return { profile: profile(byId.get(session.account)), devices: devices.map(item => ({ ...item, current: item.id === session.device })) }
    },

    edit(session, body) {
      const row = byId.get(session.account)
      const nick = body.nick === undefined ? row.nick : check.line(body.nick, 40, 'nick')
      const name = body.name === undefined ? row.name : check.line(body.name, 60, 'name')
      const avatar = body.avatar === undefined ? row.avatar : check.avatar(body.avatar)
      const open = body.open === undefined ? row.handle !== null : check.flag(body.open, 'open')
      const record = body.record === undefined ? row.record : Number(check.flag(body.record, 'record'))
      const handle = open ? check.handle(nick) : null
      if (open && db.prepare('SELECT 1 FROM accounts WHERE handle = ? AND id <> ?').get(handle, row.id)) throw new Refusal(409, 'nick-taken')
      db.prepare('UPDATE accounts SET nick = ?, name = ?, avatar = ?, handle = ?, record = ? WHERE id = ?')
        .run(nick, name, avatar, handle, record, row.id)
      return { profile: profile(byId.get(row.id)) }
    },

    async password(session, body) {
      const row = byId.get(session.account)
      if (!await secret.opens(check.bytes(body.oldAuth, 32, 'auth'), row.auth)) throw new Refusal(403, 'wrong-password')
      const keys = credentials(body), auth = await secret.seal(keys.auth)
      transaction(db, () => {
        db.prepare('UPDATE accounts SET salt = ?, auth = ?, wrapped = ? WHERE id = ?').run(keys.salt, auth, keys.wrapped, row.id)
        db.prepare('DELETE FROM devices WHERE account = ? AND id <> ?').run(row.id, session.device)
      })
      return { ok: true }
    },

    drop(session, id) {
      db.prepare('DELETE FROM devices WHERE id = ? AND account = ?').run(id, session.account)
      return { ok: true }
    },
  }
}
