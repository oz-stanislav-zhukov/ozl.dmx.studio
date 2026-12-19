import { transaction } from './db.js'
import { id as makeId } from './secrets.js'
import * as check from './validate.js'
import { Refusal } from './validate.js'

const KEEP = 20
const FIELDS = 'id, created, device, size'

export function createSnapshots(db, now) {
  const list = account => db.prepare(`SELECT ${FIELDS} FROM snapshots WHERE account = ? ORDER BY seq DESC`).all(account)
  return {
    list: session => ({ snapshots: list(session.account) }),
    get(session, id) {
      const row = db.prepare(`SELECT ${FIELDS}, data FROM snapshots WHERE id = ? AND account = ?`).get(id, session.account)
      if (!row) throw new Refusal(404, 'no-snapshot')
      return row
    },
    // base names the version this device last saw; null means "replace anyway".
    put(session, body) {
      const data = check.snapshot(body.data)
      return transaction(db, () => {
        const latest = list(session.account)[0]
        if (body.force !== true && (latest?.id ?? '') !== (body.base ?? '')) throw new Refusal(409, 'newer', { latest })
        db.prepare('INSERT INTO snapshots (id, account, created, device, size, data) VALUES (?, ?, ?, ?, ?, ?)')
          .run(makeId(), session.account, now(), session.deviceName, data.length, data)
        db.prepare(`DELETE FROM snapshots WHERE account = ? AND seq NOT IN
          (SELECT seq FROM snapshots WHERE account = ? ORDER BY seq DESC LIMIT ?)`).run(session.account, session.account, KEEP)
        return { snapshots: list(session.account) }
      })
    },
  }
}
