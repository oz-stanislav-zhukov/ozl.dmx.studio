import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)

export const id = () => randomUUID()
export const token = () => randomBytes(32).toString('base64url')
export const sha = value => createHash('sha256').update(value).digest('hex')

// The client already stretched the password; what arrives is a 32-byte proof.
export async function seal(proof) {
  const salt = randomBytes(16)
  return salt.toString('base64url') + '.' + (await derive(proof, salt, 32)).toString('base64url')
}

export async function opens(proof, stored) {
  const [salt, hash] = stored.split('.')
  return timingSafeEqual(Buffer.from(hash, 'base64url'), await derive(proof, Buffer.from(salt, 'base64url'), 32))
}

const decoySecret = randomBytes(32)
// An unknown login gets a steady fake salt, so logins cannot be probed here.
export const decoySalt = login => createHmac('sha256', decoySecret).update(login).digest().subarray(0, 16).toString('base64url')
export const decoySeal = await seal(token())

// Easy to read aloud: no 0/O/1/I/L.
export function inviteCode() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let text = ''
  while (text.length < 12) {
    const byte = randomBytes(1)[0]
    if (byte < 248) text += letters[byte % 31]
  }
  return text.match(/.{4}/g).join('-')
}
export const cleanInvite = value => String(value).toUpperCase().replace(/[^A-Z0-9]/g, '')
