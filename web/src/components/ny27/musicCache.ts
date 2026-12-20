import type { Results, Source } from './music'

// Found tracks of this session. A row carries a ticket for sending it to the
// console, and the app keeps tickets for 30 minutes and only the last 400.
const LIFE = 25 * 60_000, LIMIT = 40
const found = new Map<string, { at: number; result: Results }>()
const id = (source: Source, query: string) => source + '|' + query.trim().toLowerCase().replace(/\s+/g, ' ')

export function cached(source: Source, query: string) {
  const row = found.get(id(source, query))
  return row && Date.now() - row.at < LIFE ? row.result : undefined
}
// A failure or an empty answer is worth asking again.
export function keep(source: Source, query: string, result: Results) {
  const key = id(source, query)
  found.delete(key)
  if (!result.rows?.length) return
  found.set(key, { at: Date.now(), result })
  if (found.size > LIMIT) found.delete(found.keys().next().value!)
}
export const forgetFound = () => found.clear()
