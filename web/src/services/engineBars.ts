// Bar numbers under the red bar lines, like on the console. The console says
// only where in the bar the deck is, so the bar is counted from the track
// start: right when the beat grid begins in the first bar.
// msPerBeat is one beat in track time, whatever the pitch.
export function barAt(positionMs: number | null, phase: number | null, msPerBeat: number | null): number | null {
  if (positionMs === null || phase === null || !msPerBeat || msPerBeat <= 0) return null
  const down = positionMs - phase * msPerBeat
  return Math.floor(down / (4 * msPerBeat) + .02) + 1
}
