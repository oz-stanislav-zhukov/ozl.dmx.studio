const AVATAR = 90_000
export const SNAPSHOT = 700_000

export class Refusal extends Error {
  constructor(status, code, extra) {
    super(code)
    Object.assign(this, { status, code, extra })
  }
}
const bad = field => new Refusal(400, 'invalid-' + field)

export function login(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[a-z0-9][a-z0-9_.-]{1,31}$/.test(text)) throw bad('login')
  return text
}
// An open page lives at /@nickname, so the nickname has to fit an address.
export function handle(value) {
  const text = value.toLowerCase()
  if (!/^[a-z0-9][a-z0-9_.-]{1,31}$/.test(text)) throw bad('handle')
  return text
}
export function flag(value, field) {
  if (typeof value !== 'boolean') throw bad(field)
  return value
}
export function bytes(value, length, field) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw bad(field)
  const raw = Buffer.from(value, 'base64url')
  if (raw.length !== length || raw.toString('base64url') !== value) throw bad(field)
  return value
}
export function line(value, max, field) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cs}]/u.test(value)) throw bad(field)
  const text = value.trim()
  if ([...text].length > max) throw bad(field)
  return text
}
export function avatar(value) {
  if (value === '') return ''
  const match = typeof value === 'string' && value.length <= AVATAR &&
    /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match) throw bad('avatar')
  const raw = Buffer.from(match[2], 'base64')
  const real = match[1] === 'png' ? raw.subarray(1, 4).toString() === 'PNG'
    : match[1] === 'jpeg' ? raw[0] === 0xff && raw[1] === 0xd8
      : raw.subarray(8, 12).toString() === 'WEBP'
  if (!real) throw bad('avatar')
  return value
}
export function snapshot(value) {
  if (typeof value !== 'string' || value.length < 40 || value.length > SNAPSHOT || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw bad('snapshot')
  }
  return value
}
// 12 nonce + 32 key + 16 tag
export const wrapped = (value, field) => bytes(value, 60, field)
