import { ref, watch } from 'vue'
import { liveSoundAction } from './api'
import { accountCall, hasAccounts } from './account/api'

// The party's sound for the NY27 3D stage (owner's request 2026-12-21). The
// console gives its master as plain 16-bit stereo; this window encodes it
// (Opus, or sends it as is for "lossless") and the account sends it on. Only
// while the rail switch is on and somebody listens; nothing is read otherwise.
export type SoundQuality = '128' | '192' | '256' | '320' | '510' | 'lossless'
export const soundQualities: SoundQuality[] = ['128', '192', '256', '320', '510', 'lossless']
const KEY = 'ozldmx.stageSoundQuality'
function stored(): SoundQuality {
  try { const v = localStorage.getItem(KEY) as SoundQuality; return soundQualities.includes(v) ? v : '192' } catch { return '192' }
}
export const soundQuality = ref<SoundQuality>(stored())
watch(soundQuality, v => { try { localStorage.setItem(KEY, v) } catch { /* private mode */ } })

const READ = 200, IDLE = 2000, CHUNK = 0.25
type Packet = [number, string] | [number, string, number]

function b64(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
function unb64(text: string) {
  const s = atob(text), out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

let started = false
export function startStageSound() {
  if (started || !hasAccounts) return
  started = true
  // The time of a sample on this computer: the last read ended about now.
  let clockNext = 0, clockAt = 0
  const age = (sample: number) => Math.max(0, Math.round(performance.now() - (clockAt - (clockNext - sample) / rate * 1000)))
  let after = 0, listening = 0, rate = 0, encoder: AudioEncoder | null = null, made = ''
  let queue: Packet[] = []
  const reset = () => { try { encoder?.close() } catch { /* closed */ } encoder = null; made = ''; queue = [] }
  async function opus(rateNow: number, quality: SoundQuality) {
    const key = rateNow + ':' + quality
    if (encoder && made === key) return encoder
    reset()
    if (typeof AudioEncoder === 'undefined') return null
    const config: AudioEncoderConfig = { codec: 'opus', sampleRate: rateNow, numberOfChannels: 2, bitrate: Number(quality) * 1000 }
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return null
    encoder = new AudioEncoder({
      output: chunk => {
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        queue.push([Math.round(chunk.timestamp * rateNow / 1e6), b64(data)])
      },
      error: () => reset(),
    })
    encoder.configure(config)
    made = key
    return encoder
  }
  async function step(): Promise<number> {
    const quality = soundQuality.value
    let codec: 'opus' | 'pcm' = quality === 'lossless' ? 'pcm' : 'opus'
    let packets: Packet[] = []
    if (listening > 0) {
      const read = await liveSoundAction(after, AbortSignal.timeout(2000))
      if (read.rate && read.data) {
        if (read.rate !== rate) reset()
        rate = read.rate
        after = read.next
        clockNext = read.next; clockAt = performance.now()
        const pcm = unb64(read.data), frames = pcm.length / 4
        const enc = codec === 'opus' ? await opus(rate, quality) : null
        if (codec === 'opus' && !enc) codec = 'pcm'
        if (enc) {
          enc.encode(new AudioData({ format: 's16', sampleRate: rate, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round(read.from / rate * 1e6), data: pcm }))
          packets = queue.splice(0, 64)
        } else {
          const step = Math.round(rate * CHUNK) * 4
          for (let at = 0; at < pcm.length; at += step) packets.push([read.from + at / 4, b64(pcm.subarray(at, at + step))])
        }
      }
    } else { after = 0; reset() }
    // Each piece says how old it is, so the site can put it with the light.
    packets = packets.map(([sample, bytes]) => [sample, bytes, Math.min(60_000, age(sample))])
    const answer = await accountCall('stageSoundSend', { codec, rate: rate || 48000, channels: 2, packets })
    if (answer.off) { listening = 0; return IDLE }
    listening = answer.listening ?? 0
    return listening ? READ : IDLE
  }
  const loop = () => { step().then(wait => setTimeout(loop, wait), () => setTimeout(loop, IDLE)) }
  loop()
}
