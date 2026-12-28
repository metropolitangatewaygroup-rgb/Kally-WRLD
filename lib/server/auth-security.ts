import { createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { env } from './http'

const deriveKey = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
  scryptCallback(password, salt, KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key as Buffer))
})
const SCRYPT_N = 1 << 15
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LENGTH = 64

export const validPassword = (value: string) => value.length >= 12 && value.length <= 128

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt)
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPassword(password: string, encoded: unknown) {
  if (typeof encoded !== 'string') return false
  const [algorithm, n, r, p, saltText, keyText, extra] = encoded.split('$')
  if (algorithm !== 'scrypt' || n !== String(SCRYPT_N) || r !== String(SCRYPT_R) || p !== String(SCRYPT_P) || !saltText || !keyText || extra) return false
  try {
    const salt = Buffer.from(saltText, 'base64url')
    const expected = Buffer.from(keyText, 'base64url')
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false
    const actual = await deriveKey(password, salt)
    return timingSafeEqual(actual, expected)
  } catch { return false }
}

export const createEmailCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

export function emailCodeHash(userId: string, purpose: string, code: string) {
  const secret = env('SESSION_SECRET')
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET missing or shorter than 32 chars')
  return createHmac('sha256', secret).update(`${userId}:${purpose}:${code}`).digest('hex')
}

export function matchesEmailCode(userId: string, purpose: string, code: string, expected: string) {
  const actual = Buffer.from(emailCodeHash(userId, purpose, code), 'hex')
  const stored = Buffer.from(expected, 'hex')
  return actual.length === stored.length && timingSafeEqual(actual, stored)
}
