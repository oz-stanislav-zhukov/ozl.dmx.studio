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

// The verified photo provides these eight color families, not firmware RGB.
// Reuse the panel's existing approximations for both the badge and the cover.
const referenceInk: Readonly<Partial<Record<string, string>>> = {
  '2A': '#63dccb',
  '3A': '#b6e85c',
  '3B': '#9ae754',
  '5A': '#ffbb92',
  '5B': '#ff9a55',
  '8A': '#cbadf4',
  '10A': '#7fcbff',
  '10B': '#8ba8ff',
}

function referenceHue(ink: string): number {
  const rgb = Number.parseInt(ink.slice(1), 16)
  const red = rgb >> 16, green = (rgb >> 8) & 255, blue = rgb & 255
  const max = Math.max(red, green, blue), chroma = max - Math.min(red, green, blue)
  if (!chroma) return 0
  const sector = max === red ? (green - blue) / chroma
    : max === green ? 2 + (blue - red) / chroma : 4 + (red - green) / chroma
  return Math.round(hue(sector * 60) * 1000) / 1000
}

export function coverPalette(raw: unknown, title = ''): CoverPalette {
  const key = typeof raw === 'string' && raw.length <= 8 ? raw.trim().toUpperCase() : ''
  const match = /^([1-9]|1[0-2])([AB])$/.exec(key)
  if (!match) return neutral

  // Vary the gradient's angle between tracks, never its key or color family.
  let texture = 0
  for (const ch of title.slice(0,256)) texture = (Math.imul(texture,31) + ch.charCodeAt(0)) >>> 0
  const ink = referenceInk[key]
  const h = ink ? referenceHue(ink) : hues[Number(match[1])-1]!
  const isMajor = match[2] === 'B'
  return {
    camelot:key,
    pattern:isMajor?'major':'minor',
    angle: (isMajor ? 124 : 153) + texture % 23,
    light:ink ?? `hsl(${hue(h+12)} ${isMajor?94:68}% ${isMajor?69:79}%)`,
    color:`hsl(${h} ${isMajor?85:66}% ${isMajor?53:51}%)`,
    shade:`hsl(${ink ? h : hue(h-14)} ${isMajor?78:52}% ${isMajor?22:24}%)`,
  }
}
