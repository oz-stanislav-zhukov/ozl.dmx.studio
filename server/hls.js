// The party's sound as ordinary HLS (owner's request 2026-12-22): Studio's
// Opus packets are cut here into one-second fragmented MP4 segments, kept in
// memory only, with the party's time of each segment in the playlist
// (PROGRAM-DATE-TIME), so the site puts the light on the sound's own clock.
const SEGMENT = 1, KEEP = 12, TS = 48000

const u8 = n => Uint8Array.of(n & 255)
const u16 = n => Uint8Array.of((n >> 8) & 255, n & 255)
const u32 = n => Uint8Array.of((n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255)
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b }
const ascii = s => Buffer.from(s, 'latin1')
const zeros = n => new Uint8Array(n)
function box(type, ...parts) {
  const body = Buffer.concat(parts.map(p => Buffer.from(p)))
  return Buffer.concat([Buffer.from(u32(body.length + 8)), ascii(type), body])
}
const full = (type, version, flags, ...parts) => box(type, u8(version), u8(flags >> 16), u16(flags & 0xffff), ...parts)
const MATRIX = [u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]

function init(rate) {
  const opus = box('Opus', zeros(6), u16(1), zeros(8), u16(2), u16(16), u16(0), u16(0), u32(TS << 16 >>> 0),
    box('dOps', u8(0), u8(2), u16(312), u32(TS), u16(0), u8(0))) // Chrome wants the same rate in both
  const stbl = box('stbl', full('stsd', 0, 0, u32(1), opus), full('stts', 0, 0, u32(0)), full('stsc', 0, 0, u32(0)),
    full('stsz', 0, 0, u32(0), u32(0)), full('stco', 0, 0, u32(0)))
  const minf = box('minf', full('smhd', 0, 0, u16(0), u16(0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl)
  const mdia = box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(TS), u32(0), u16(0x55c4), u16(0)),
    full('hdlr', 0, 0, u32(0), ascii('soun'), zeros(12), ascii('Sound\0')), minf)
  const trak = box('trak', full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), zeros(8), u16(0), u16(0), u16(0x100), u16(0), ...MATRIX, u32(0), u32(0)), mdia)
  const moov = box('moov', full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x10000), u16(0x100), zeros(10), ...MATRIX, zeros(24), u32(2)),
    trak, box('mvex', full('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0))))
  return Buffer.concat([box('ftyp', ascii('iso6'), u32(0), ascii('iso6'), ascii('mp41')), moov])
}

function fragment(seq, start, samples) {
  const trun = () => full('trun', 0, 0x301, u32(samples.length), u32(dataOffset), ...samples.flatMap(([d, b]) => [u32(d), u32(b.length)]))
  let dataOffset = 0
  const build = () => box('moof', full('mfhd', 0, 0, u32(seq)), box('traf', full('tfhd', 0, 0x20000, u32(1)), full('tfdt', 1, 0, u64(start)), trun()))
  dataOffset = build().length + 8
  return Buffer.concat([build(), box('mdat', ...samples.map(([, b]) => b))])
}

export function createHls(now) {
  let rate = 0, map = 0, maps = new Map(), segments = [], seq = 0
  let open = null, nextSample = -1, gap = true, discontinuities = 0
  // The party's time of sample 0: the earliest estimate seen, creeping up
  // slowly (the console's clock is not ours). Segment times follow the samples,
  // so a late request never shifts them.
  let zero = null
  const listeners = new Map() // remote -> last playlist read
  function close() {
    if (!open?.samples.length) { open = null; return }
    const duration = open.samples.reduce((s, [d]) => s + d, 0) / TS
    segments.push({ seq, map, at: open.at, duration, gap: open.gap, body: fragment(seq + 1, open.start, open.samples) })
    seq++
    if (segments.length > KEEP) { segments.shift(); if (segments[0].gap) discontinuities++ }
    for (const id of maps.keys()) if (!segments.some(one => one.map === id) && id !== map) maps.delete(id)
    open = null
  }
  // Another count of samples, in the same playlist.
  function restart() { close(); gap = true; nextSample = -1; zero = null }
  return {
    handover: restart,
    // packets: [sample, Buffer, captured at (server ms)], in sample order.
    push(codec, nextRate, packets) {
      if (codec !== 'opus') return
      if (nextRate !== rate) { close(); rate = nextRate; map++; maps.set(map, init(rate)); gap = true; nextSample = -1; zero = null }
      for (let i = 0; i < packets.length; i++) {
        const [sample, bytes, made] = packets[i]
        if (sample < nextSample - rate) restart() // the console counts anew
        if (sample < nextSample) continue // a repeat
        const guess = made - sample / rate * 1000
        if (zero === null || Math.abs(guess - zero) > 2000) zero = guess // a new run
        else zero = guess < zero ? guess : zero + (guess - zero) * .002
        const at = zero + sample / rate * 1000
        const step = (packets[i + 1]?.[0] ?? sample + Math.round(rate / 50)) - sample
        if (nextSample >= 0 && sample - nextSample > rate / 10) { close(); gap = true } // a hole: the player starts anew
        const start = Math.round(sample / rate * TS), duration = Math.round((sample + step) / rate * TS) - start
        if (!open) { open = { start, at, gap, samples: [] }; gap = false }
        open.samples.push([duration, bytes])
        nextSample = sample + step
        if ((start + duration - open.start) / TS >= SEGMENT) close()
      }
    },
    // How many pages fetched the playlist lately (Studio sends only for them).
    listening() {
      const t = now()
      for (const [who, at] of listeners) if (at < t - 10_000) listeners.delete(who)
      return listeners.size
    },
    playlist(who) {
      listeners.set(who, now())
      if (segments.length < 3) return null
      let text = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:' + Math.ceil(Math.max(...segments.map(s => s.duration))) +
        '\n#EXT-X-MEDIA-SEQUENCE:' + segments[0].seq + '\n#EXT-X-DISCONTINUITY-SEQUENCE:' + discontinuities + '\n'
      let mapNow = 0
      segments.forEach((one, i) => {
        if (one.gap && i) text += '#EXT-X-DISCONTINUITY\n'
        if (one.map !== mapNow) { text += '#EXT-X-MAP:URI="init-' + one.map + '.mp4"\n'; mapNow = one.map }
        text += '#EXT-X-PROGRAM-DATE-TIME:' + new Date(one.at).toISOString() + '\n#EXTINF:' + one.duration.toFixed(3) + ',\n' + one.seq + '.m4s\n'
      })
      return text
    },
    init: id => maps.get(id) ?? null,
    segment: id => segments.find(one => one.seq === id)?.body ?? null,
    reset() { close(); segments = []; maps.clear(); rate = 0; nextSample = -1; gap = true },
  }
}
