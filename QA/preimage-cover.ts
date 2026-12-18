export interface CoverPalette {
  camelot: string | null
  pattern: 'minor' | 'major' | 'neutral'
  angle: number
  light: string
  color: string
  shade: string
}

// Original Camelot hue families in wheel order, interpreted for a small dark UI:
// mint, green, lime, yellow, peach, coral, pink, magenta, violet, indigo, sky, cyan.
// https://mixedinkey.com/camelot-wheel/
const hues = [153, 137, 97, 53, 30, 12, 347, 311, 278, 250, 207, 182] as const
const neutral: CoverPalette = {
  camelot: null, pattern: 'neutral', angle: 135, light: 'hsl(218 14% 65%)',
  color: 'hsl(220 10% 38%)', shade: 'hsl(224 16% 18%)',
}
const hue = (x:number) => (x % 360 + 360) % 360

export function coverPalette(raw: unknown, title = ''): CoverPalette {
  const key = typeof raw === 'string' && raw.length <= 8 ? raw.trim().toUpperCase() : ''
  const match = /^([1-9]|1[0-2])([AB])$/.exec(key)
  if (!match) return neutral

  // Vary the gradient's angle between tracks, never its key or color family.
  let texture = 0
  for (const ch of title.slice(0,256)) texture = (Math.imul(texture,31) + ch.charCodeAt(0)) >>> 0
  const h = hues[Number(match[1])-1]!, isMajor = match[2] === 'B'
  return {
    camelot:key,
    pattern:isMajor?'major':'minor',
    angle: (isMajor ? 124 : 153) + texture % 23,
    light:`hsl(${hue(h+12)} ${isMajor?94:68}% ${isMajor?69:79}%)`,
    color:`hsl(${h} ${isMajor?85:66}% ${isMajor?53:51}%)`,
    shade:`hsl(${hue(h-14)} ${isMajor?78:52}% ${isMajor?22:24}%)`,
  }
}
