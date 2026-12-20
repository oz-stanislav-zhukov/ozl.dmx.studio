import { transaction } from './db.js'
import * as check from './validate.js'
import { Refusal } from './validate.js'

const DAY = 86_400_000
export const COUNTED = 30_000 // a shorter start is a cue, not a play
const KEPT = 100_000, PAGE = 30, LIVE = 75_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// One bad row (a wrong clock, an odd title) must not hold back the others.
function clean(row, time) {
  try {
    if (!row || typeof row !== 'object' || !UUID.test(row.id) || !UUID.test(row.set)) return null
    const { startedAt, endedAt, playedMs, setMs, offset } = row
    if (![startedAt, endedAt, playedMs, setMs, offset].every(Number.isSafeInteger)) return null
    if (startedAt < time - 30 * DAY || endedAt > time + 120_000 || playedMs < COUNTED || playedMs > endedAt - startedAt + 1000 ||
      setMs < playedMs || setMs > 7 * DAY || Math.abs(offset) > 840) return null
    const title = check.line(row.title, 160, 'title'), artist = check.line(row.artist ?? '', 120, 'artist')
    return title ? { ...row, title, artist, closed: row.closed === true ? 1 : 0 } : null
  } catch { return null }
}

export function createPlays(db, now) {
  const find = db.prepare('SELECT seq FROM plays WHERE account = ? AND id = ?')
  const count = db.prepare('SELECT COUNT(*) AS n FROM plays WHERE account = ?')
  const insert = db.prepare(`INSERT INTO plays (account, id, set_id, title, artist, song, started, ended, played, updated, closed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const grow = db.prepare(`UPDATE plays SET ended = MAX(ended, ?), played = MAX(played, ?), closed = MAX(closed, ?), updated = ?,
    artist = CASE WHEN artist = '' THEN ? ELSE artist END WHERE seq = ?`)
  const saveSet = db.prepare(`INSERT INTO sets (account, id, started, ended, played, offset) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (account, id) DO UPDATE SET started = MIN(started, excluded.started), ended = MAX(ended, excluded.ended),
    played = MAX(played, excluded.played)`)
  const page = db.prepare(`SELECT seq, title, artist, started, played, updated, closed FROM plays
    WHERE account = ? AND (started, seq) < (?, ?) ORDER BY started DESC, seq DESC LIMIT ?`)
  const songs = db.prepare(`SELECT title, MAX(artist) AS artist, COUNT(*) AS plays, SUM(played) AS ms FROM plays
    WHERE account = ? GROUP BY song ORDER BY plays DESC, ms DESC, MAX(seq) DESC LIMIT 5`)
  const artists = db.prepare(`SELECT artist AS title, COUNT(*) AS plays, SUM(played) AS ms FROM plays
    WHERE account = ? AND artist <> '' GROUP BY lower(artist) ORDER BY plays DESC, ms DESC, MAX(seq) DESC LIMIT 5`)
  const totals = db.prepare('SELECT COUNT(*) AS plays, COUNT(DISTINCT song) AS songs, MIN(started) AS since FROM plays WHERE account = ?')
  const allSets = db.prepare('SELECT started, ended, played, offset FROM sets WHERE account = ? ORDER BY started')
  const perSet = db.prepare(`SELECT s.started, s.offset, COUNT(*) AS plays FROM plays p
    JOIN sets s ON s.account = p.account AND s.id = p.set_id WHERE p.account = ? AND s.started > ? GROUP BY s.id`)

  const dayOf = row => Math.floor((row.started + row.offset * 60_000) / DAY)

  function stats(account) {
    const rows = allSets.all(account), time = now(), days = new Map()
    let total = 0, longest = 0, sets = 0, best = 0, run = 0, last, previous, open
    for (const row of rows) {
      const day = dayOf(row)
      total += row.played
      const cell = days.get(day) ?? { day, ms: 0, plays: 0 }
      cell.ms += row.played
      days.set(day, cell)
      if (last === undefined || day > last) { run = last !== undefined && day === last + 1 ? run + 1 : 1; last = day; best = Math.max(best, run) }
      // Restarting Studio in the middle of a set does not split it.
      if (previous && row.started - previous.ended < 20 * 60_000) open += row.played
      else { sets++; open = row.played }
      previous = !previous || row.ended > previous.ended ? row : previous
      longest = Math.max(longest, open)
    }
    const today = Math.floor((time + (rows.at(-1)?.offset ?? 0) * 60_000) / DAY)
    for (const row of perSet.all(account, time - 400 * DAY)) days.get(dayOf(row)).plays += row.plays
    return {
      ...totals.get(account), ms: total, sets, longest, best, streak: last !== undefined && last >= today - 1 ? run : 0, today,
      days: [...days.values()].filter(cell => cell.day > today - 372), top: { songs: songs.all(account), artists: artists.all(account) },
    }
  }
  function list(account, before) {
    let started = Number.MAX_SAFE_INTEGER, seq = Number.MAX_SAFE_INTEGER
    if (before !== undefined) {
      const match = /^(\d{1,15})\.(\d{1,12})$/.exec(before)
      if (!match) throw new Refusal(400, 'invalid-cursor')
      started = Number(match[1]); seq = Number(match[2])
    }
    const rows = page.all(account, started, seq, PAGE + 1), shown = rows.slice(0, PAGE), time = now()
    return {
      plays: shown.map(row => ({ id: row.seq, title: row.title, artist: row.artist, started: row.started, ms: row.played,
        live: !row.closed && row.updated > time - LIVE,
        // Time since the last word from Studio: a running track has played on.
        age: row.closed ? 0 : Math.max(0, time - row.updated) })),
      next: rows.length > PAGE ? shown.at(-1).started + '.' + shown.at(-1).seq : null,
    }
  }

  return {
    list, stats,
    add(session, body) {
      if (!Array.isArray(body.plays) || !body.plays.length || body.plays.length > 100) throw new Refusal(400, 'invalid-plays')
      if (!db.prepare('SELECT record FROM accounts WHERE id = ?').get(session.account).record) throw new Refusal(409, 'recording-off')
      const time = now()
      return transaction(db, () => {
        let saved = 0, stored = count.get(session.account).n
        for (const raw of body.plays) {
          const row = clean(raw, time)
          if (!row) continue
          const known = find.get(session.account, row.id)
          if (known) grow.run(row.endedAt, row.playedMs, row.closed, time, row.artist, known.seq)
          else if (stored < KEPT) {
            stored++
            insert.run(session.account, row.id, row.set, row.title, row.artist, (row.title + '\n' + row.artist).toLowerCase(),
              row.startedAt, row.endedAt, row.playedMs, time, row.closed)
          } else continue
          saveSet.run(session.account, row.set, row.startedAt, row.endedAt, row.setMs, row.offset)
          saved++
        }
        return { saved }
      })
    },
  }
}
