import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto'
import { promisify } from 'util'

const scrypt = promisify(scryptCb)

export const MIN_PASSWORD_LENGTH = 4
export const MAX_PASSWORD_LENGTH = 100

// Stored as "scrypt$<salt>$<hash>" so the scheme can change later
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = await scrypt(password, salt, 32)
  return `scrypt$${salt}$${hash.toString('hex')}`
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !password || password.length > MAX_PASSWORD_LENGTH) return false
  if (typeof stored !== 'string') return false
  const [scheme, salt, hex] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hex) return false

  const expected = Buffer.from(hex, 'hex')
  const actual = await scrypt(password, salt, expected.length)
  return timingSafeEqual(actual, expected)
}

// Owner keys are long random secrets, so a fast hash is enough (unlike human passwords)
export function createOwnerKey() {
  return randomBytes(24).toString('base64url')
}

export function hashOwnerKey(key) {
  return createHash('sha256').update(key).digest('hex')
}

export function verifyOwnerKey(key, storedHash) {
  if (typeof key !== 'string' || !key || key.length > 100 || typeof storedHash !== 'string') return false
  const actual = Buffer.from(hashOwnerKey(key), 'hex')
  const expected = Buffer.from(storedHash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
