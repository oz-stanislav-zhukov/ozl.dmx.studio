import type { EngineDeck } from './engineTelemetry'
import { shape, type Envelope, type Shape } from './engineWave.ts'

// The console's readings wander by about 50 ms around the true position.
// The lane runs on its own clock at the deck's speed and is drawn towards the
// readings slowly; only a real jump (seek, cue, loop) moves it at once.
const SETTLE_MS = 2500
const JUMP_MS = 400
const SHIFT_MS = 150 // a smaller lasting difference is a jump as well
const SHIFT_AFTER = 350
const SILENT_MS = 300 // no new readings: stand still, as the card does

export class LaneMotion {
  ms: number | null = null
  phase: number | null = null
  // The deck's active loop: inside it the clock turns back at the end, as the
  // console does, instead of running past and waiting for the next reading.
  loop: { ms: number; endMs: number } | null = null
  private seen: { deck: EngineDeck; at: number } | undefined
  private last = 0
  private since = 0
  private away = 0

  read(deck: EngineDeck, now: number) { this.seen = { deck, at: now } }
  private jump(ms: number, phase: number | null, now: number) {
    this.ms = ms; this.phase = phase; this.since = now; this.away = 0
  }
  step(now: number) {
    const seen = this.seen, dt = now - this.last
    this.last = now
    if (!seen || seen.deck.positionMs === null || !seen.deck.msPerBeat) { this.ms = this.phase = null; return }
    const { deck } = seen, beat = deck.msPerBeat!, quiet = now - seen.at
    const rate = deck.playing && deck.bpm ? beat * deck.bpm / 60000 : 0
    const loop = this.loop, inLoop = !!loop && loop.endMs - loop.ms > 20 && deck.positionMs! >= loop.ms - 30 && deck.positionMs! <= loop.endMs + 600
    const wrap = (ms: number) => inLoop && ms > loop!.endMs ? loop!.ms + (ms - loop!.ms) % (loop!.endMs - loop!.ms) : ms
    const wanted = wrap(deck.positionMs! + Math.min(quiet, SILENT_MS) * rate)
    const beatAt = (ms: number) => deck.phase === null ? null : deck.phase + (ms - deck.positionMs!) / beat
    if (this.ms === null || dt > 500) return this.jump(wanted, beatAt(wanted), now)
    if (quiet > SILENT_MS) return
    const run = wrap(this.ms + dt * rate), gap = wanted - run
    this.away = Math.abs(gap) > SHIFT_MS ? this.away + dt : 0
    if (Math.abs(gap) > JUMP_MS || this.away > SHIFT_AFTER) return this.jump(wanted, beatAt(wanted), now)
    if (!rate) this.since = now
    // Right after a jump one reading is all there is, so it settles faster.
    const settle = rate ? Math.min(SETTLE_MS, Math.max(150, now - this.since)) : 120
    const pull = 1 - Math.exp(-dt / settle)
    this.ms = run + gap * pull
    const target = beatAt(this.ms)
    if (target === null || this.phase === null) { this.phase = target; return }
    const ran = this.phase + (this.ms - run + dt * rate) / beat
    const off = ((target - ran + 2) % 4 + 4) % 4 - 2
    this.phase = Math.abs(off) > .35 ? target : ran + off * pull
  }
}

export const SPAN = 16 // beats across the lane
const COLUMNS = 500 // across the lane, two units each
const UNIT = 2
export interface Tile { paths: Shape; origin: number; step: number; beat: number; width: number; env: Envelope }

// A stretch of wave three lanes long that only slides. Its columns lie on a
// fixed grid of the track, so the outline does not shimmer while it moves.
export function laneTile(env: Envelope, ms: number, beat: number): Tile {
  const step = SPAN * beat / 1000 / COLUMNS, count = COLUMNS * 3
  const first = Math.round(ms / 1000 / step) - COLUMNS * 1.5
  const width = (count - 1) * UNIT
  return { env, step, beat, width, origin: (first + .5) * step, paths: shape(env, first * step, (first + count) * step, count, width) }
}
export const tileX = (tile: Tile, ms: number) => (ms / 1000 - tile.origin) / tile.step * UNIT
export function tileFits(tile: Tile | null, env: Envelope, ms: number, beat: number): tile is Tile {
  if (!tile || tile.env !== env || Math.abs(tile.beat / beat - 1) > .002) return false
  const x = tileX(tile, ms)
  return x >= 520 && x <= tile.width - 520
}
