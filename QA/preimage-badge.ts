import { coverPalette } from './engineCover'

// The Numark reference colors the characters, not the badge. These few
// shades approximate the supplied photo; they are not firmware RGB values.
// Unpictured keys keep the existing generated-cover Camelot color family.
const referenceInk: Readonly<Record<string, string>> = {
  '2A': '#63dccb',
  '3A': '#b6e85c',
  '3B': '#9ae754',
  '5A': '#ffbb92',
  '5B': '#ff9a55',
  '8A': '#cbadf4',
  '10A': '#7fcbff',
  '10B': '#8ba8ff',
}

export function engineKeyInk(raw: unknown): string | undefined {
  const palette = coverPalette(raw)
  return palette.camelot ? referenceInk[palette.camelot] ?? palette.light : undefined
}
