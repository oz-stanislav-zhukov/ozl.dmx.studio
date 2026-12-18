import assert from 'node:assert/strict'
import test from 'node:test'
import { engineMedia, mediaAssetPath, normalizeWaveform } from '../web/src/services/engineMedia.ts'
import { shape } from '../web/src/services/engineWave.ts'

const a = '0123456789abcdef0123456789abcd11'
const b = '0123456789abcdef0123456789abcd22'
const c = '0123456789abcdef0123456789abcd33'
const bands = 1024
const title = 'Identical visible title; identity is not this string'

function packed(reverse = false) {
  const bytes = Buffer.alloc(bands * 3)
  const rows = [[225, 0, 0], [0, 177, 0], [0, 0, 201], [68, 111, 238]]
  for (let i = 0; i < bands; i++) {
    const [low, mid, high] = rows[Math.floor(i / (bands / 4))]
    bytes[i * 3] = reverse ? high : low
    bytes[i * 3 + 1] = mid
    bytes[i * 3 + 2] = reverse ? low : high
  }
  return bytes.toString('base64')
}

function m(deck, generation, durationMs = 256000) {
  return { deck, sourceId: 'local:' + deck, generation, ageMs: 15, title, artist: 'Timing Fixture',
    key: null, deckColor: null, artwork: false, waveform: true, durationMs }
}
function native(ref, coverageMs = ref.durationMs) {
  return { version: 1, deck: ref.deck, sourceId: ref.sourceId, generation: ref.generation,
    durationMs: ref.durationMs, binsPerSecond: bands * 1000 / coverageMs, encoding: 'uint8',
    bands: packed(ref.deck === 2) }
}
function live(id, yes = true) {
  return { id, sourceId: 'local:' + id, live: yes, clockOnly: false }
}
function upper(p, n) {
  return [...p.matchAll(/(?:M| L)(-?\d+\.\d+),(-?\d+\.\d+)/g)].slice(0, n).map(x => Number(x[2]))
}
function closeTo(actual, expected, delta = 1e-6) {
  assert.ok(Math.abs(actual - expected) < delta, actual + ' differs from ' + expected)
}

test('native RGB triples survive real Studio normalization, all channels and all quarters', () => {
  const left = m(1, a), right = m(2, b, 369000)
  for (const ref of [left, right]) {
    const env = normalizeWaveform(native(ref), ref)
    assert.ok(env?.bands)
    assert.equal(env.bands[0].length, 1024)
    assert.equal(env.rms, undefined, 'never invent RMS from RGB peaks')
    closeTo(env.duration, ref.durationMs / 1000)
    const channels = env.bands
    const leftOrRight = ref.deck === 1 ? 0 : 2
    closeTo(channels[leftOrRight][0], 225 / 255)
    assert.equal(channels[1][0], 0)
    closeTo(channels[1][300], 177 / 255)
    closeTo(channels[2-leftOrRight][650], 201 / 255)
    closeTo(channels[1].at(-1), 111 / 255)
    const n = 64
    const full = shape(env, 0, env.duration, n)
    assert.equal(full.inner, '')
    assert.equal(full.colors?.length, 3)
    const s = full.colors.map(x => upper(x, n))
    assert.ok(s[leftOrRight][8] < 35)
    assert.equal(s[1][8], 50)
    assert.ok(s[1][24] < 35)
    assert.equal(s[leftOrRight][24], 50)
    assert.ok(s[2-leftOrRight][40] < 35)
    assert.ok(s[1][63] < 45, 'right edge uses the final measured analysis')
  }
})

test('scrolling shape at start, middle and true end does not wrap or fabricate outside-track peaks', () => {
  const d = m(1, a)
  const env = normalizeWaveform(native(d), d)
  assert.ok(env)
  const n = 40
  const half = 4
  const elapsed = [0, env.duration / 4, env.duration / 2, env.duration]
  const p = elapsed.map(x => upper(shape(env, x-half, x+half, n).outer, n))
  assert.deepEqual(p[0].slice(0, 19), Array(19).fill(50))
  assert.ok(p[0].slice(21).some(x => x < 45))
  assert.ok(p[1].every(x => x < 49))
  assert.ok(p[2].every(x => x < 49))
  assert.ok(p[3].slice(0, 19).some(x => x < 45))
  assert.deepEqual(p[3].slice(21), Array(19).fill(50))
  assert.deepEqual(upper(shape(env, env.duration + 10, env.duration + 20, n).outer, n), Array(n).fill(50))
})

test('different deck, simultaneous generation, stale/invalid data or wrong track duration clear only the affected deck', () => {
  const old = m(1, a)
  const next = m(1, c)
  const right = m(2, b, 390000)
  const initial = engineMedia({ decks: [old, right] }, [live(1), live(2)], 10)
  assert.equal(initial[1].generation, a)
  assert.equal(initial[2].generation, b)
  const simultaneous = engineMedia({ decks: [old, next, right] }, [live(1), live(2)], 10)
  assert.equal(simultaneous[1], undefined)
  assert.equal(simultaneous[2].generation, b)
  const newest = engineMedia({ decks: [next, right] }, [live(1), live(2)], 10)
  assert.equal(newest[1].title, old.title)
  assert.equal(newest[1].generation, c)
  assert.equal(normalizeWaveform(native(old), newest[1]), null, 'an old response must not follow a same-title reload')
  assert.ok(normalizeWaveform(native(right), newest[2]))
  const stale = engineMedia({ decks: [{ ...next, ageMs: 4990 }, right] }, [live(1), live(2)], 18)
  assert.equal(stale[1], undefined)
  assert.equal(stale[2].generation, b)
  assert.equal(engineMedia({ decks: [next, right] }, [live(1, false), live(2)], 10)[1], undefined)
  const ok = native(next)
  for (const malformed of [
    { ...ok, deck: 2 }, { ...ok, sourceId:'local:2' }, { ...ok, encoding:'pcm' },
    { ...ok, bands: ['rgb'] }, { ...ok, bands: ok.bands.slice(0, -8) },
    { ...ok, bands: ok.bands + '=' }, { ...ok, binsPerSecond: 0 },
    { ...ok, durationMs: ok.durationMs + 4500 },
    { ...ok, rms: [10, 20, 30] },
  ]) assert.equal(normalizeWaveform(malformed, newest[1]), null)
  assert.equal(mediaAssetPath(next, 'waveform'), '/api/engine-media/1/' + c + '/waveform')
  assert.equal(mediaAssetPath({ ...next, generation:'https://outside.invalid/x' }, 'waveform'), null)
})

test('strict r4: a genuine sub-Hz overview is drawn only through its measured tail', {
  skip: process.env.OZL_ENFORCE_NATIVE_R4 !== '1',
}, () => {
  const ref = m(1, c, 1_440_950)
  const data = { ...native(ref, 1_440_000), coverageMs: 1_440_000, kind:'native-overview' }
  assert.ok(data.binsPerSecond > 0 && data.binsPerSecond < 1)
  const env = normalizeWaveform(data, ref)
  assert.ok(env, 'rejecting <1Hz loses a perfectly valid 1024-bin long Engine overview')
  assert.equal(env.peaks.length, 1024)
  closeTo(env.duration, 1440.95)
  closeTo(env.binsPerSecond, 1024 / 1440)
  const tail = upper(shape(env, 1440.15, 1440.85, 32).outer, 32)
  assert.deepEqual(tail, Array(32).fill(50), 'the unmeasured tail must not be populated by real-looking peaks')
  assert.ok(upper(shape(env, 1439.1, 1439.9, 20).outer, 20).some(n => n < 35), 'last measured native bin was lost')
})

