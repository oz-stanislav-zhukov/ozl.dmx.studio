// How badly a deck's tempo fits the master for a clean blend: 0 is fine,
// 1 is far off. A little off is fine; half and double time count as a match.
const EASY = 1.5 // percent apart that still blends
const FAR = 8 // percent apart that is plainly wrong

export function tempoClash(bpm: number | null, master: number | null): number {
  if (!bpm || !master || bpm <= 0 || master <= 0) return 0
  const apart = Math.min(...[1, 2, .5].map(k => Math.abs(bpm * k / master - 1) * 100))
  return Math.min(1, Math.max(0, (apart - EASY) / (FAR - EASY)))
}
