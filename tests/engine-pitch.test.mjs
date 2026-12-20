import assert from 'node:assert/strict'
import test from 'node:test'
import { deckPitchPercent, engineDecks, freshDeckSamples } from '../web/src/services/engineTelemetry.ts'

const local = (values = {}) => ({ deck: 1, source: 'local', sourceId: 'local:1', master: true,
  lead: true, playing: true, cue: false, bpm: 128, currentBpm: 128, pitch: 0, beat: 0.5,
  positionMs: 12000, stale: false, at: 1, observedAgeMs: 0, ...values })
const status = (decks, values = {}) => ({ decks, decksAgeMs: 0, deckError: '',
  capabilities: { deckTelemetry: 1 }, ...values })

test('exact NH10 clock measurements ignore the helper default zero without affecting transport/BPM', () => {
  const one = local({ bpm: 128, currentBpm: 128.001556396484 })
  const two = local({ deck: 2, sourceId: 'local:2', bpm: 130, currentBpm: 128.001556396484, playing: false })
  for (const removePitch of [false, true]) {
    if (removePitch) {
      delete one.pitch
      delete two.pitch
    }
    const [a, b] = engineDecks(status([one, two]), true, 50)
    assert.equal(a.pitch.toFixed(2), '0.00')
    assert(a.pitch > 0, 'preserve native precision until display')
    assert.equal(b.pitch.toFixed(2), '-1.54')
    assert.equal(a.bpm, 128.001556396484)
    assert(a.phase > one.beat && a.positionMs > one.positionMs)
    assert.equal(b.phase, two.beat)
    assert.equal(b.positionMs, two.positionMs)
  }
})

test('local and peer use the matching native effective rate, including positive, center, and synced >100', () => {
  for (const source of ['local', 'peer']) {
    assert.equal(deckPitchPercent(local({ source, bpm: 128, currentBpm: 144, pitch: -12 })), 12.5)
    assert.equal(deckPitchPercent(local({ source, bpm: 128, currentBpm: 128 })), 0)
    assert.equal(deckPitchPercent(local({ source, bpm: 64, currentBpm: 160 })), 150)
  }
})

test('ProLink direct pitch remains authoritative; absent/NaN pitch does not borrow its BPM ratio', () => {
  const network = local({ source: 'prolink', currentBpm: 160, pitch: -3.75 })
  assert.equal(engineDecks(status([network]), true, 0)[0].pitch, -3.75)
  assert.equal(deckPitchPercent({ ...network, pitch: 0 }), 0)
  for (const pitch of [undefined, null, NaN, Infinity, '2']) {
    assert.equal(deckPitchPercent({ ...network, pitch }), null)
  }
})

test('no numeric display for missing, non-finite, non-positive, or unrecognized native evidence', () => {
  for (const invalid of [undefined, null, 0, -128, NaN, Infinity, '128']) {
    assert.equal(deckPitchPercent(local({ bpm: invalid })), null)
    assert.equal(deckPitchPercent(local({ currentBpm: invalid })), null)
  }
  assert.equal(deckPitchPercent(local({ bpm: Number.MIN_VALUE, currentBpm: Number.MAX_VALUE })), null)
  assert.equal(deckPitchPercent(local({ source: 'unknown', currentBpm: 144, pitch: -3 })), null)
})

test('same observation and source chosen before projection; no borrowing fields or clock', () => {
  const one = local({ currentBpm: 0 })
  const peer = local({ source: 'peer', sourceId: 'peer:1', bpm: 120, currentBpm: 126 })
  const manual = { source: 'manual', deck: 1, bpm: 130, beat: 0, playing: true }
  for (const rows of [[peer, one], [one, peer]]) {
    const wire = status(rows, { clock: manual })
    assert.equal(freshDeckSamples(wire, true, 0).get(1).sample, one)
    assert.equal(engineDecks(wire, true, 0)[0].pitch, null)
  }
  assert.equal(engineDecks(status([peer, { ...one, stale: true }]), true, 0)[0].pitch.toFixed(2), '5.00')
  const legacy = engineDecks({ clock: { ...manual, source: 'deck' } }, true, 0)[0]
  assert(legacy.live && legacy.clockOnly)
  assert.equal(legacy.pitch, null)
})

test('both surfaces reject stale or unavailable observations rather than showing zero', () => {
  const active = local({ currentBpm: 144, observedAgeMs: 400 })
  const wire = status([active], { decksAgeMs: 700 })
  assert.equal(engineDecks(wire, true, 399)[0].pitch, 12.5)
  for (const [s, connected, elapsed] of [
    [wire, true, 400], [wire, false, 399], [null, true, 0], [status([]), true, 0],
    [status([active], { deckError: 'offline fixture' }), true, 0],
    [status([{ ...active, stale: true }]), true, 0],
    [status([{ ...active, observedAgeMs: -1 }]), true, 0],
  ]) {
    assert.equal(freshDeckSamples(s, connected, elapsed).get(1) ?? null, null)
    assert.equal(engineDecks(s, connected, elapsed)[0].pitch, null)
  }
})