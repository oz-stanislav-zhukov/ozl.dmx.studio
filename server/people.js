import { Refusal } from './validate.js'

// The page anyone can open by nickname. It exists only while the owner keeps
// it open, and never shows the sign-in name, devices or settings.
export function createPeople(db, plays, live) {
  const find = db.prepare('SELECT id, nick, name, avatar, created FROM accounts WHERE handle = ?')
  const person = handle => {
    const row = find.get(String(handle).toLowerCase())
    if (!row) throw new Refusal(404, 'no-profile')
    return row
  }
  return {
    exists: handle => { person(handle) },
    profile(handle) {
      const row = person(handle)
      return { nick: row.nick, name: row.name, avatar: row.avatar, created: row.created, live: live.get(row.id), light: live.lit(row.id), stats: plays.stats(row.id), ...plays.list(row.id) }
    },
    plays: (handle, before) => plays.list(person(handle).id, before),
  }
}
