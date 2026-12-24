// Several Studios may send the same thing at once (owner's request
// 2026-12-24). One of them carries it: the first that came. The others are
// told nobody needs them, keep asking, and the next one takes over once the
// carrier has been silent for `hold` ms.
export function createLease(now, hold) {
  const rows = new Map() // what -> { device, account, at }
  const fresh = row => !!row && row.at > now() - hold
  return {
    take(what, session) {
      const row = rows.get(what)
      if (fresh(row) && row.device !== session.device) return false
      rows.set(what, { device: session.device, account: session.account, at: now() })
      return true
    },
    holds: (what, session) => rows.get(what)?.device === session.device,
    holder: what => rows.get(what) ?? null,
    drop: what => { rows.delete(what) },
  }
}
