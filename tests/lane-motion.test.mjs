import test from 'node:test'
import assert from 'node:assert/strict'
import { LaneMotion, laneTile, tileX, tileFits } from '../web/src/services/laneMotion.ts'

const deck = (positionMs, phase, playing = true) => ({ positionMs, phase, playing, bpm: 120, msPerBeat: 500 })
// Readings ten times a second with the saw-like error seen on the console.
function play(motion, from, to, start = 0, noise = t => ((t * 7) % 900) / 9 - 50) {
  const speeds = []
  let before = null
  for (let t = from; t < to; t += 1000 / 60) {
    if (Math.floor(t / 100) !== Math.floor((t - 1000 / 60) / 100)) {
      const ms = start + t + noise(Math.floor(t / 100) * 100)
      motion.read(deck(ms, (ms / 500) % 4), t)
    }
    motion.step(t)
    if (before !== null) speeds.push((motion.ms - before) / (1000 / 60))
    before = motion.ms
  }
  return speeds
}
test('uneven readings do not shake the lane and it stays on time', () => {
  const motion = new LaneMotion()
  play(motion, 0, 6000)
  const speeds = play(motion, 6000, 12000)
  assert.ok(Math.max(...speeds) < 1.04 && Math.min(...speeds) > .96, Math.min(...speeds) + '..' + Math.max(...speeds))
  assert.ok(Math.abs(motion.ms - 12000) < 30, String(motion.ms))
})
test('a seek jumps, pause stands, silence stands', () => {
  const motion = new LaneMotion()
  play(motion, 0, 3000)
  play(motion, 3000, 3200, 60000)
  assert.ok(Math.abs(motion.ms - 63200) < 80)
  for (let t = 3200; t < 4200; t += 16) { motion.read(deck(63150, 1, false), t); motion.step(t) }
  assert.ok(Math.abs(motion.ms - 63150) < 1)
  motion.read(deck(63150, 1), 4200)
  for (let t = 4200; t < 6000; t += 16) motion.step(t)
  assert.ok(motion.ms < 63150 + 330)
})
test('a tile keeps its outline when the next one takes over', () => {
  const peaks = Float32Array.from({ length: 30000 }, (_, i) => Math.abs(Math.sin(i * 1.7)))
  const env = { duration: 200, binsPerSecond: 150, peaks }
  const a = laneTile(env, 50000, 431), b = laneTile(env, 55003, 431)
  const height = (tile, ms) => { const p = tile.paths.outer.slice(1).split(' L')[Math.round(tileX(tile, ms) / 2)].split(','); return p[1] }
  const ms = (b.origin + 700 * b.step) * 1000
  assert.equal(height(a, ms), height(b, ms))
  assert.ok(tileFits(a, env, 50000, 431) && !tileFits(a, env, 90000, 431) && !tileFits(a, env, 50000, 440))
})
