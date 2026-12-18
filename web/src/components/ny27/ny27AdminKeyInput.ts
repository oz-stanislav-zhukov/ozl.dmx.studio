export type AdminKeyInputState = 'empty' | 'valid' | 'source' | 'spacing' | 'characters' | 'short' | 'long' | 'encoding'
export type AdminKeyInput =
  | { state: 'valid'; key: string }
  | { state: Exclude<AdminKeyInputState, 'valid'> }

const canonical = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/

export function inspectAdminKeyInput(raw: string): AdminKeyInput {
  // Only trim boundaries, as the existing field did. Do not search a URL,
  // join lines, remove dividers, convert Base64, or repair a key.
  if (raw.length > 4096) return { state: 'long' }
  const value = raw.trim()
  if (!value) return { state: 'empty' }
  if (/^(?:https?:\/\/|www\.|bearer\s|[?#&{\["']|(?:key|token|secret)\s*[:=])/i.test(value)) {
    return { state: 'source' }
  }
  if (/[\s\u200b\u200c\u200d\u2060]/u.test(value)) return { state: 'spacing' }
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return { state: 'characters' }
  if (value.length < 43) return { state: 'short' }
  if (value.length > 43) return { state: 'long' }
  return canonical.test(value) ? { state: 'valid', key: value } : { state: 'encoding' }
}
