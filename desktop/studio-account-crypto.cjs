'use strict'

// Everything is sealed here, before it leaves this computer. The server gets
// only a login proof and ciphertext, never the password or the data key.
const { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scrypt } = require('node:crypto')
const { promisify } = require('node:util')
const zlib = require('node:zlib')

const derive = promisify(scrypt)
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip)
const cost = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 2 ** 20 }
const maxPlain = 8 * 2 ** 20
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const text = buffer => buffer.toString('base64url')
const raw = value => Buffer.from(value, 'base64url')

function seal(key, plain, label) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(label))
  return text(Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]))
}

function open(key, sealed, label) {
  const data = raw(sealed)
  if (data.length < 28) throw Error('Sealed data is too short.')
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    .setAAD(Buffer.from(label)).setAuthTag(data.subarray(-16))
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()])
}

async function fromPassword(password, salt) {
  const both = await derive(Buffer.from(password.normalize('NFKC')), raw(salt), 64, cost)
  return { auth: text(both.subarray(0, 32)), kek: both.subarray(32) }
}

function newRecovery() {
  let code = ''
  while (code.length < 28) {
    const byte = randomBytes(1)[0]
    if (byte < 248) code += alphabet[byte % 31]
  }
  return code.match(/.{4}/g).join('-')
}

function fromRecovery(code) {
  const clean = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')
  const root = createHash('sha256').update(clean).digest()
  const part = label => Buffer.from(hkdfSync('sha256', root, 'ozl-studio-recovery', label, 32))
  return { auth: text(part('auth')), kek: part('key') }
}

const keyLabel = 'ozl-studio-key-1', dataLabel = 'ozl-studio-data-1'

module.exports = {
  fromPassword, fromRecovery, newRecovery,
  newKey: () => randomBytes(32),
  newSalt: () => text(randomBytes(16)),
  wrapKey: (kek, key) => seal(kek, key, keyLabel),
  unwrapKey: (kek, sealed) => open(kek, sealed, keyLabel),
  sealDocument: async (key, value) => seal(key, await gzip(Buffer.from(JSON.stringify(value))), dataLabel),
  openDocument: async (key, sealed) =>
    JSON.parse((await gunzip(open(key, sealed, dataLabel), { maxOutputLength: maxPlain })).toString('utf8')),
}
