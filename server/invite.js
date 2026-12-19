import { isAbsolute } from 'node:path'
import { openDB } from './db.js'
import { cleanInvite, inviteCode, sha } from './secrets.js'

// node invite.js [days] prints a one-time registration code.
export function addInvite(db, days = 7, now = Date.now()) {
  const code = inviteCode()
  db.prepare('INSERT INTO invites (hash, expires) VALUES (?, ?)').run(sha(cleanInvite(code)), now + days * 86_400_000)
  return code
}

if (import.meta.main) {
  const directory = process.env.STUDIO_DATA_DIR ?? '', days = Number(process.argv[2] ?? 7)
  if (!isAbsolute(directory)) throw Error('STUDIO_DATA_DIR must be an absolute path')
  if (!(days > 0 && days <= 90)) throw Error('Days must be 1..90')
  const db = openDB(directory)
  console.log(addInvite(db, days))
  db.close()
}
