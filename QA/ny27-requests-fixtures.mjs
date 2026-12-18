// Small generated PCM fixtures; no personal music or controller coordinates.
import { Buffer } from 'node:buffer'

function chunk(tag, data) {
  const header = Buffer.alloc(8)
  header.write(tag, 0, 4, 'ascii')
  header.writeUInt32LE(data.length, 4)
  return Buffer.concat([header, data, ...(data.length & 1 ? [Buffer.alloc(1)] : [])])
}

export function taggedWave(title = '', artist = '') {
  const fmt = Buffer.alloc(16)
  fmt.writeUInt16LE(1, 0)
  fmt.writeUInt16LE(1, 2)
  fmt.writeUInt32LE(44100, 4)
  fmt.writeUInt32LE(88200, 8)
  fmt.writeUInt16LE(2, 12)
  fmt.writeUInt16LE(16, 14)
  const tags = title || artist ? [chunk('LIST', Buffer.concat([
    Buffer.from('INFO'), ...(title ? [chunk('INAM', Buffer.from(title + '\0', 'latin1'))] : []),
    ...(artist ? [chunk('IART', Buffer.from(artist + '\0', 'latin1'))] : []),
  ]))] : []
  const content = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), ...tags, chunk('data', Buffer.alloc(1764))])
  return chunk('RIFF', content)
}

function syncsafe(val) {
  return Buffer.from([val >> 21 & 0x7f, val >> 14 & 0x7f, val >> 7 & 0x7f, val & 0x7f])
}

export function taggedMp3(title, artist, version) {
  const frame = (id, text) => {
    const value = Buffer.from('\x03' + text)
    return Buffer.concat([Buffer.from(id), syncsafe(value.length), Buffer.alloc(2), value])
  }
  const tags = Buffer.concat([frame('TIT2', title), frame('TPE1', artist), frame('TXXX', 'VERSION\0' + version)])
  const packet = Buffer.alloc(417)
  packet.set([0xff, 0xfb, 0x90, 0x64])
  return Buffer.concat([Buffer.from([73, 68, 51, 4, 0, 0]), syncsafe(tags.length), tags, packet, packet])
}

export function taggedFlac(title, artist, version) {
  const le = x => {const bytes=Buffer.alloc(4);bytes.writeUInt32LE(x);return bytes}
  const put = x => {const bytes=Buffer.from(x);return Buffer.concat([le(bytes.length),bytes])}
  const streaminfo = Buffer.alloc(34)
  streaminfo.writeUInt16BE(4096, 0)
  streaminfo.writeUInt16BE(4096, 2)
  streaminfo.writeUInt32BE((44100 * 4096) + 0xf000, 10)
  const comments = Buffer.concat([put('test'), le(3), put('TITLE=' + title), put('ARTIST=' + artist), put('VERSION=' + version)])
  return Buffer.concat([
    Buffer.from('fLaC'), Buffer.from([0, 0, 0, 34]), streaminfo,
    Buffer.from([0x84, comments.length >> 16, comments.length >> 8 & 255, comments.length & 255]), comments,
  ])
}

export function localFile(relativePath, bytes) {
  const file = new File([bytes], relativePath.split('/').at(-1))
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return file
}
