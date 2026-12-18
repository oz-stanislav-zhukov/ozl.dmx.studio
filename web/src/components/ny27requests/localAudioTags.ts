export interface AudioTags {
  title?: string
  artist?: string
  version?: string
}

const HEAD_LIMIT = 192 * 1024
const TEXT_LIMIT = 1024
const utf8 = new TextDecoder()
const latin = new TextDecoder('windows-1252')
const utf16LE = new TextDecoder('utf-16le')
const utf16BE = new TextDecoder('utf-16be')

const ascii = (bytes: Uint8Array, start: number, size: number) =>
  String.fromCharCode(...bytes.subarray(start, start + size))
const u32 = (b: Uint8Array, at: number, little = false) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, little)
const syncsafe = (b: Uint8Array, at: number) =>
  b.subarray(at, at + 4).reduce((total, byte) => total * 128 + (byte & 127), 0)

function clean(value: string) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, 240)
}
function set(tags: AudioTags, key: keyof AudioTags, value: string) {
  const text = clean(value)
  if (text && !tags[key]) tags[key] = text
}
function encodedText(data: Uint8Array) {
  if (!data.length) return ''
  const text = data.subarray(1, TEXT_LIMIT)
  if (data[0] === 0) return latin.decode(text)
  if (data[0] === 3) return utf8.decode(text)
  if (data[0] === 2 || (text[0] === 0xfe && text[1] === 0xff)) return utf16BE.decode(text)
  if (data[0] === 1) return utf16LE.decode(text)
  return ''
}

function id3(b: Uint8Array, out: AudioTags) {
  const version = b[3]
  if (b.length < 10 || version < 2 || version > 4 || (b[5] & 0x80) || (version === 2 && b[5] & 0x40)) return
  const end = Math.min(b.length, 10 + syncsafe(b, 6))
  let p = 10
  if (b[5] & 0x40 && p + 4 <= end) p += version === 4 ? syncsafe(b, p) : 4 + u32(b, p)
  const header = version === 2 ? 6 : 10
  while (p + header <= end) {
    const key = ascii(b, p, version === 2 ? 3 : 4)
    if (!/^[A-Z0-9]+$/.test(key)) break
    const size = version === 2 ? (b[p + 3] << 16) + (b[p + 4] << 8) + b[p + 5]
      : version === 4 ? syncsafe(b, p + 4) : u32(b, p + 4)
    const start = p + header
    if (!size || start + size > end) break
    const flags = version === 2 ? 0 : b[p + 9] & (version === 4 ? 0x4f : 0xe0)
    if (!flags) {
      const value = b.subarray(start, start + size)
      if (key === 'TIT2' || key === 'TT2') set(out, 'title', encodedText(value))
      else if (key === 'TPE1' || key === 'TP1') set(out, 'artist', encodedText(value))
      else if (key === 'TIT3' || key === 'TT3') set(out, 'version', encodedText(value))
      else if (key === 'TXXX' || key === 'TXX') {
        const [label, text] = encodedText(value).split('\0')
        if (text && /^(?:version|mix|mixname|remix)$/i.test(label.trim())) set(out, 'version', text)
      }
    }
    p = start + size
  }
}

function vorbis(b: Uint8Array, p: number, end: number, out: AudioTags) {
  if (p + 4 > end) return
  p += 4 + u32(b, p, true)
  if (p + 4 > end) return
  const count = Math.min(u32(b, p, true), 512)
  p += 4
  for (let i = 0; i < count && p + 4 <= end; i++) {
    const size = u32(b, p, true)
    p += 4
    if (p + size > end) break
    if (size <= TEXT_LIMIT) {
      const line = utf8.decode(b.subarray(p, p + size))
      const eq = line.indexOf('=')
      const key = line.slice(0, eq).toUpperCase()
      if (eq > 0) {
        if (key === 'TITLE') set(out, 'title', line.slice(eq + 1))
        if (key === 'ARTIST') set(out, 'artist', line.slice(eq + 1))
        if (key === 'VERSION' || key === 'MIX') set(out, 'version', line.slice(eq + 1))
      }
    }
    p += size
  }
}

function flac(b: Uint8Array, out: AudioTags) {
  for (let p = 4, i = 0; p + 4 <= b.length && i < 128; i++) {
    const type = b[p]
    const size = (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]
    p += 4
    if (p + size > b.length) break
    if ((type & 127) === 4) vorbis(b, p, p + size, out)
    p += size
    if (type & 128) break
  }
}

function oggVorbis(b: Uint8Array, out: AudioTags) {
  // Up to the final page-boundary of two small header packets, not PCM.
  let packet: number[] = []
  let count = 0
  for (let p = 0; p + 27 <= b.length && count < 2;) {
    if (ascii(b, p, 4) !== 'OggS') return false
    const lengths = b[p + 26]
    let body = p + 27 + lengths
    if (body > b.length) return false
    for (let i = 0; i < lengths; i++) {
      const size = b[p + 27 + i]
      if (body + size > b.length || packet.length + size > HEAD_LIMIT) return false
      packet.push(...b.subarray(body, body + size))
      body += size
      if (size < 255) {
        const bytes = new Uint8Array(packet)
        if ((count === 0 && (bytes[0] !== 1 || ascii(bytes, 1, 6) !== 'vorbis'))) return false
        if (count === 1) {
          if (bytes[0] === 3 && ascii(bytes, 1, 6) === 'vorbis') vorbis(bytes, 7, bytes.length, out)
          return true
        }
        count++
        packet = []
      }
    }
    p = body
  }
  return count > 0
}

function riff(b: Uint8Array, p: number, end: number, out: AudioTags, wave: boolean, info = false) {
  for (let i = 0; p + 8 <= end && i < 256; i++) {
    const key = ascii(b, p, 4)
    const size = u32(b, p + 4, wave)
    const start = p + 8
    const endChunk = start + size
    if (endChunk > end) break
    if (key.toLowerCase() === 'id3 ' && ascii(b, start, 3) === 'ID3') id3(b.subarray(start, endChunk), out)
    else if (wave && key === 'LIST' && !info && size >= 4 && ascii(b, start, 4) === 'INFO') {
      riff(b, start + 4, endChunk, out, true, true)
    } else if (info || !wave) {
      const field = key === 'INAM' || key === 'NAME' ? 'title'
        : key === 'IART' || key === 'AUTH' ? 'artist' : null
      if (field) set(out, field, latin.decode(b.subarray(start, Math.min(endChunk, start + TEXT_LIMIT))))
    }
    p = endChunk + (size & 1)
  }
}

function hasPcmFormat(b: Uint8Array, wave: boolean) {
  for (let p = 12, i = 0; p + 8 <= b.length && i < 256; i++) {
    const type = ascii(b, p, 4)
    const size = u32(b, p + 4, wave)
    const start = p + 8
    if (start + size > b.length) return false
    if (wave && type === 'fmt ' && size >= 16) {
      const format = b[start] + b[start + 1] * 256
      return [1, 3, 0xfffe].includes(format) && b[start + 2] > 0 &&
        u32(b, start + 4, true) > 0
    }
    if (!wave && type === 'COMM' && size >= 18) return b[start] + b[start + 1] > 0
    p = start + size + (size & 1)
  }
  return false
}

function mp4(b: Uint8Array, p: number, end: number, out: AudioTags, depth = 0) {
  if (depth > 6) return
  for (let i = 0; p + 8 <= end && i < 512; i++) {
    const size = u32(b, p)
    const type = ascii(b, p + 4, 4)
    const next = size ? p + size : end
    if (size === 1 || next <= p + 7) break
    if (['moov', 'udta', 'meta', 'ilst'].includes(type)) {
      mp4(b, p + (type === 'meta' ? 12 : 8), Math.min(next, end), out, depth + 1)
    } else if (next <= end && (type === '©nam' || type === '©ART' || type === 'aART') &&
      p + 24 <= next && ascii(b, p + 12, 4) === 'data' && u32(b, p + 16) === 1) {
      set(out, type === '©nam' ? 'title' : 'artist', utf8.decode(b.subarray(p + 24, Math.min(next, p + 24 + TEXT_LIMIT))))
    }
    p = next
  }
}

function hasAudioFrame(b: Uint8Array, ext: 'mp3' | 'aac') {
  for (let i = 0; i + 4 <= b.length && i < 256; i++) {
    const a = b[i + 1], detail = b[i + 2]
    if (b[i] !== 0xff) continue
    if (ext === 'aac' && (a & 0xf6) === 0xf0 && ((detail >> 2) & 15) < 13) return true
    if (ext === 'mp3' && (a & 0xe0) === 0xe0 && ((a >> 3) & 3) !== 1 && (a & 6) === 2 &&
      (detail >> 4) > 0 && (detail >> 4) < 15 && ((detail >> 2) & 3) !== 3) return true
  }
  return false
}

export const AUDIO_EXTENSIONS = new Set(['mp3', 'aac', 'm4a', 'alac', 'wav', 'aif', 'aiff', 'flac', 'ogg'])

export async function readLocalAudio(file: Blob, extension: string): Promise<AudioTags | null> {
  if (file.size < 12 || !AUDIO_EXTENSIONS.has(extension)) return null
  const prefix = new Uint8Array(await file.slice(0, HEAD_LIMIT).arrayBuffer())
  const tags: AudioTags = {}
  const magic = ascii(prefix, 0, 4)
  const type = ascii(prefix, 8, 4)
  if (extension === 'mp3' || extension === 'aac') {
    let header = prefix
    if (ascii(prefix, 0, 3) === 'ID3') {
      id3(prefix, tags)
      const start = 10 + syncsafe(prefix, 6) + (prefix[3] === 4 && (prefix[5] & 0x10) ? 10 : 0)
      header = start + 4 < prefix.length ? prefix.subarray(start, start + 256)
        : new Uint8Array(await file.slice(start, start + 256).arrayBuffer())
    }
    if (!hasAudioFrame(header, extension)) return null
    if (extension === 'mp3' && (!tags.title || !tags.artist) && file.size >= 128) {
      const tail = new Uint8Array(await file.slice(-128).arrayBuffer())
      if (ascii(tail, 0, 3) === 'TAG') {
        set(tags, 'title', latin.decode(tail.subarray(3, 33)))
        set(tags, 'artist', latin.decode(tail.subarray(33, 63)))
      }
    }
  } else if (extension === 'wav' && (magic === 'RIFF' || magic === 'RF64') && type === 'WAVE') {
    if (!hasPcmFormat(prefix, true)) return null
    riff(prefix, 12, prefix.length, tags, true)
  } else if ((extension === 'aiff' || extension === 'aif') && magic === 'FORM' && /^(?:AIFF|AIFC)$/.test(type)) {
    if (!hasPcmFormat(prefix, false)) return null
    riff(prefix, 12, prefix.length, tags, false)
  } else if (extension === 'flac' && magic === 'fLaC' && prefix.length >= 42 &&
    (prefix[4] & 127) === 0 && prefix[5] === 0 && prefix[6] === 0 && prefix[7] === 34) {
    flac(prefix, tags)
  } else if (extension === 'ogg' && magic === 'OggS') {
    if (!oggVorbis(prefix, tags)) return null
  } else if ((extension === 'm4a' || extension === 'alac') && ascii(prefix, 4, 4) === 'ftyp') {
    mp4(prefix, 0, prefix.length, tags)
  } else return null
  return tags
}
