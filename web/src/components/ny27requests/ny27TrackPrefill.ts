export interface Ny27TrackPrefill { title: string; artist: string }
const unsafeField = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u

function field(value: unknown) {
  if (typeof value !== 'string' || value.length > 120 || unsafeField.test(value)) return ''
  return value.trim()
}

export function parseNy27TrackPrefill(raw: unknown): Ny27TrackPrefill | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const values = raw as Record<string, unknown>
  const keys = Object.keys(values)
  if (keys.length !== 2 || !keys.includes('title') || !keys.includes('artist')) return null
  const title = field(values.title), artist = field(values.artist)
  return title && artist ? { title, artist } : null
}

export function parseNy27TrackClipboard(raw: string): Ny27TrackPrefill | null {
  if (raw.length > 244) return null
  const lines = raw.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  return lines.length === 2 ? parseNy27TrackPrefill({ title: lines[0], artist: lines[1] }) : null
}
