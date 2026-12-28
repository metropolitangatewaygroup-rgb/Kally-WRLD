// Field-level encryption for bank account numbers. AES-256-GCM, random 96-bit IV per value, key from BANK_ENC_KEY.
// Format: v1.<iv>.<tag>.<ciphertext> (base64url). The key is 32 bytes given as 64 hex chars or base64.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { env, HttpError } from './http'

function key(): Buffer {
  const raw = env('BANK_ENC_KEY')
  if (!raw) throw new HttpError(503, 'not_configured', 'Bank details are not available yet. BANK_ENC_KEY is not set.')
  const b = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
  if (b.length !== 32) throw new HttpError(503, 'not_configured', 'BANK_ENC_KEY must be 32 bytes (64 hex characters).')
  return b
}
export const bankKeyConfigured = () => { try { key(); return true } catch { return false } }

export function encryptField(plain: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}
export function decryptField(blob: string): string {
  const [v, iv, tag, ct] = blob.split('.')
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad ciphertext')
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8')
}
// Deterministic fingerprint so we can enforce "no duplicate account per user" without storing the number.
export const fingerprint = (bankCode: string, number: string) => createHmac('sha256', key()).update(`${bankCode}:${number}`).digest('hex')
