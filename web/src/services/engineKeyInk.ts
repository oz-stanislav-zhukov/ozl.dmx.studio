import { coverPalette } from './engineCover'

export function engineKeyInk(raw: unknown): string | undefined {
  const palette = coverPalette(raw)
  return palette.camelot ? palette.light : undefined
}
