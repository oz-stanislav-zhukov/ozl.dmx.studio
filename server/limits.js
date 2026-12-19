import { isIP } from 'node:net'
import { Refusal } from './validate.js'

// NY27 on the same host is the only client and replaces X-Real-IP itself.
export function remote(req) {
  const value = req.headers['x-real-ip']
  return typeof value === 'string' && isIP(value) ? value : 'local'
}

export function createLimits(now, max = 4096) {
  const rows = new Map()
  return function take(key, limit, window) {
    const time = now()
    let row = rows.get(key)
    if (!row || row.until <= time) {
      if (rows.size >= max) for (const [other, value] of rows) if (value.until <= time) rows.delete(other)
      if (rows.size >= max) throw new Refusal(429, 'rate-limited')
      rows.set(key, row = { count: 0, until: time + window })
    }
    if (++row.count > limit) throw new Refusal(429, 'rate-limited', { retry: Math.ceil((row.until - time) / 1000) })
  }
}
