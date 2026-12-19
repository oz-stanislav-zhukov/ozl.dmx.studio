import assert from 'node:assert/strict'
import test from 'node:test'
import { EnginePresentationCache } from '../web/src/services/enginePresentation.ts'

const epoch = 'a'.repeat(32) + ':1'
const media = (deck, generation = 'g' + deck, more = {}) => ({
  deck, sourceId: 'local:' + deck, generation, ageMs: 0, title: 'Track ' + deck, artist: 'Fixture',
  key: '5A', deckColor: '#a0e35a', artwork: true, waveform: true, durationMs: 240000, ...more,
})
const deck = (id, extra = {}) => ({ deck: id, source: 'local', sourceId: 'local:' + id, at: 33,
  playing: true, cue: false, beat: 1, bpm: 120, currentBpm: 120, positionMs: 25400, stale: false, observedAgeMs: 0, ...extra,
})
const mixers = { engine: { deckMixer: { source: 'nh10-planck', ageMs: 0, ch1: .62, ch2: .4, crossfader: .5, crossfaderEnabled: true } } }
const status = (clocks = [deck(1), deck(2)], tracks = [media(1), media(2)], extra = {}) => ({
  decksAgeMs: 0, decks: clocks, deckPresentationV1: { epoch, decks: tracks }, ...mixers, ...extra,
})

test('same independent native generation preserves bounded confirmed fields without animating a missing clock', () => {
  const c = new EnginePresentationCache()
  const first = c.read(status(), true, 0, 0, 500)
  const blank = media(1, 'g1', { title: null, key: '', waveform: undefined, artwork: undefined, deckColor: '' })
  const snapshot = status([deck(1, { stale: true }), deck(2, { at: 40, positionMs: 5000 })], [blank, media(2)])
  const gap = c.read(snapshot, true, 0, 0, 3100) // clock held 2.6 s: snapshot
  assert.deepEqual(gap.media[1], first.media[1])
  assert.equal(gap.decks[0].positionMs, first.decks[0].positionMs)
  assert(gap.stale.has(1))
  assert.equal(gap.stale.has(2), false)
  assert.equal(gap.decks[1].positionMs, 5000)
  const repeat = c.read(snapshot, true, 20, 0, 3400)
  assert.equal(repeat.decks[0].positionMs, first.decks[0].positionMs)
  const expired = c.read(snapshot, true, 0, 0, 10501) // track identity hold is 10 s (mobile RTT)
  assert.equal(expired.media[1].title, null)
  assert.equal(expired.media[1].waveform, false)
  assert.equal(expired.decks[0].live, false)
})

test('explicit real Pause, beat zero, proven start zero and fader zero survive; unverifiable legacy zero stays unknown', () => {
  const c = new EnginePresentationCache()
  c.read(status(), true, 0, 0, 500)
  const trueZero = deck(1, { at: 37, playing: false, beat: 0, positionMs: 0, positionValid: true })
  const newMix = { deckMixer: { source: 'nh10-planck', ageMs: 0, ch1: 0, ch2: 1, crossfader: 0, crossfaderEnabled: false } }
  const fresh = c.read(status([trueZero, deck(2)], [media(1), media(2)], { engine: newMix }), true, 7, 1, 600)
  assert.deepEqual([fresh.decks[0].playing, fresh.decks[0].phase, fresh.decks[0].positionMs], [false, 0, 0])
  assert.deepEqual([fresh.mixer.ch1, fresh.mixer.crossfader, fresh.mixer.crossfaderEnabled], [0, 0, false])
  const legacy = c.read(status([{ ...trueZero, at: 39, positionValid: undefined }]), true, 0, 0, 800)
  assert.equal(legacy.decks[0].positionMs, null)
})

test('a short missing witness keeps the same card, and a track boundary fences old timing', () => {
  const c = new EnginePresentationCache()
  c.read(status(), true, 0, 0, 500)
  const gap = c.read(status([deck(1), deck(2)], [media(2)]), true, 0, 0, 550)
  assert.equal(gap.media[1].title, 'Track 1', 'a 50 ms gap must not blank the card')
  assert.equal(gap.stale.has(1), false, 'nor flash the Snapshot badge')
  assert.equal(gap.media[2].title, 'Track 2')
  const after = c.read(status([deck(1), deck(2)], [media(1, 'other'), media(2)]), true, 0, 0, 600)
  assert.equal(after.media[1].generation, 'other')
  assert.equal(after.decks[0].positionMs, null)
  assert.equal(after.decks[1].positionMs, 25400)
  const ordered = c.read(status([deck(1, { at: 40, positionMs: 15 }), deck(2)], [media(1, 'other'), media(2)]), true, 0, 0, 650)
  assert.equal(ordered.decks[0].positionMs, 15)
  const late = c.read(status(), true, 0, 0, 675)
  assert.equal(late.media[1], undefined, 'a retired generation never reappears')
})

test('legacy clock defaults and duplicate/wrong-source media cannot introduce a false current reading', () => {
  const c = new EnginePresentationCache()
  const malformed = c.read(status([deck(1, { bpm: 0, currentBpm: 0, positionMs: 0, playing: false, beat: 0 })],
    [media(1), media(1, 'second'), media(2, 'g2', { sourceId: 'peer:2' })]), true, 0, 0, 500)
  assert.deepEqual(malformed.media, {})
  assert.equal(malformed.decks[0].live, false)
  assert.equal(malformed.decks[0].playing, null)

  const valid = c.read(status(), true, 0, 0, 600)
  const fallback = c.read(status([deck(1, { at: 39, currentBpm: 0, playing: false }), deck(2)]), true, 0, 0, 1400)
  assert.equal(fallback.stale.has(1), false, 'a short gap does not flash the badge')
  assert.equal(fallback.decks[0].bpm, valid.decks[0].bpm)
  assert.equal(fallback.decks[0].playing, false)
})

test('endpoint epoch clears timing, cached artwork flags and mixer fallback even when the slot and generation are reused', () => {
  const c = new EnginePresentationCache()
  c.read(status(), true, 0, 0, 500)
  const oldMissingMix = c.read(status(undefined, undefined, { engine: undefined }), true, 0, 0, 550)
  assert.equal(oldMissingMix.mixer.ch1, .62)
  assert.equal(oldMissingMix.mixerStale, false)
  assert.equal(oldMissingMix.mixer.crossfaderEnabled, null)
  const switched = c.read(status([deck(1, { stale: true })], [], {
    deckPresentationV1: { epoch: 'b'.repeat(32) + ':2', decks: [media(1, 'g1', { title: null, artwork: undefined })] }, engine: undefined,
  }), true, 0, 0, 600)
  assert.equal(switched.media[1].title, null)
  assert.equal(switched.media[1].artwork, false)
  assert.equal(switched.decks[0].live, false)
  assert.equal(switched.mixer.ch1, null)
  const blink = c.read(status(), false, 1600, 0, 2200)
  assert.equal(blink.media[1].generation, 'g1', 'a short link silence keeps the card')
  assert.equal(c.read(status(), false, 3600, 0, 4200).stale.has(1), true)
  const disconnected = c.read(status(), false, 6100, 0, 6700)
  assert.deepEqual(disconnected.media, {})
  assert.equal(disconnected.mixer.crossfader, null)
})

test('stale transport, forged producer and failed link never refresh a previous observation', () => {
  const c = new EnginePresentationCache()
  c.read(status(), true, 0, 0, 1000)
  const noMix = { engine: { deckMixer: { source: 'audio', ch1: 1, ageMs: 0 } } }
  assert.equal(c.read(status(undefined, undefined, noMix), true, 0, 0, 1300).mixer.ch1, null)
  const late = c.read(status(), true, 3200, 800, 4500)
  assert(late.stale.has(1), 'a late transport may only show the held card as a snapshot')
  assert.equal(c.read(status(), true, 10600, 10600, 11400).media[1], undefined, 'too-late transport never refreshes the hold (last fresh at 1300)')
  assert.equal(c.read(status(), true, -1, 0, 1900).decks[0].live, false)
})

test('owner report: 60 ms media gaps do not erase title, cover or color; long loss clears; a new track inherits nothing', () => {
  const c = new EnginePresentationCache()
  const first = c.read(status(), true, 0, 0, 500)
  for (const now of [560, 620, 680]) {
    const blip = c.read(status([deck(1, { at: 33 + now }), deck(2)], [media(2)]), true, 0, 0, now)
    assert.deepEqual(blip.media[1], first.media[1])
    assert.equal(blip.stale.has(1), false)
    assert.equal(blip.decks[0].bpm, 120, 'tempo keeps arriving')
    c.read(status(), true, 0, 0, now + 20)
  }
  // Live console: track identity arrives ~every 1.3 s with ageMs up to ~1.45 s.
  for (const now of [1200, 2500, 3800]) {
    const slow = c.read(status([deck(1, { at: now }), deck(2)], [media(1, 'g1', { ageMs: 1440 }), media(2)]), true, 0, 300, now)
    assert.equal(slow.media[1].title, 'Track 1', 'slow identity refresh keeps the card')
    assert.equal(slow.stale.has(1), false, 'and never shows Snapshot')
  }
  const seen = 3800 - 1440 - 300
  const longer = c.read(status([deck(1, { at: seen + 6200 }), deck(2)], [media(2)]), true, 0, 0, seen + 6200)
  assert.equal(longer.media[1].title, 'Track 1')
  assert(longer.stale.has(1), 'badge only after a real interruption')
  const lost = c.read(status([deck(1, { at: seen + 10100 }), deck(2)], [media(2)]), true, 0, 0, seen + 10100)
  assert.equal(lost.media[1], undefined)
  const next = c.read(status([deck(1, { at: seen + 10200 }), deck(2)],
    [media(1, 'next', { title: null, artist: null, deckColor: '', key: '', artwork: false }), media(2)]), true, 0, 0, seen + 10200)
  assert.equal(next.media[1].generation, 'next')
  assert.deepEqual([next.media[1].title, next.media[1].artist, next.media[1].deckColor, next.media[1].artwork], [null, null, null, false])
})

test('a different track during the gap replaces the held card immediately', () => {
  const c = new EnginePresentationCache()
  c.read(status(), true, 0, 0, 500)
  c.read(status([deck(1), deck(2)], [media(2)]), true, 0, 0, 540)
  const swapped = c.read(status([deck(1, { at: 50 }), deck(2)], [media(1, 'new', { title: 'Other' }), media(2)]), true, 0, 0, 580)
  assert.equal(swapped.media[1].title, 'Other')
  assert.equal(swapped.media[1].generation, 'new')
})

test('owner report: a busy link during a track download never blanks the deck', () => {
  const c = new EnginePresentationCache()
  const first = c.read(status(), true, 0, 100, 1000)
  const slow = c.read(status(), true, 900, 1234, 3000) // RTT 1234 ms as on the screenshot
  const gap = c.read(status(), false, 1700, 1234, 3800)
  for (const view of [slow, gap]) {
    assert.equal(view.media[1].title, 'Track 1')
    assert.equal(view.media[1].deckColor, first.media[1].deckColor)
    assert.equal(view.decks[0].live, true)
    assert.equal(view.decks[0].bpm, 120)
    assert.equal(view.mixer.crossfader, .5)
  }
})
