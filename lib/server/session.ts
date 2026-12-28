// Signed HttpOnly session cookie. Holds only the Kally user id; role and status are re-read from the DB on every request.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from './http'

export const COOKIE = 'kw_session'
export const SESSION_TTL = 7 * 24 * 3600
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const mac = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest()

export function signSession(uid: string, version: number): string {
  const secret = env('SESSION_SECRET')
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET missing or shorter than 32 chars')
  const now = Math.floor(Date.now() / 1000)
  const body = b64u(JSON.stringify({ uid, version, iat: now, exp: now + SESSION_TTL }))
  return `${body}.${b64u(mac(secret, body))}`
}
export function readSession(req: Request): { uid: string; version: number } | null {
  const secret = env('SESSION_SECRET')
  if (!secret || secret.length < 32) return null
  const raw = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))
  if (!raw) return null
  const [body, sig] = raw.slice(COOKIE.length + 1).split('.')
  if (!body || !sig) return null
  try {
    const a = mac(secret, body), b = Buffer.from(sig, 'base64url')
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const p = JSON.parse(Buffer.from(body, 'base64url').toString())
    return typeof p.exp === 'number' && p.exp > Date.now() / 1000 && typeof p.uid === 'string' && Number.isSafeInteger(p.version) && p.version >= 0 ? { uid: p.uid, version: p.version } : null
  } catch { return null }
}
export const cookieHeader = (v: string, maxAge: number) => `${COOKIE}=${v}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`
