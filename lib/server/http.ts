// HTTP helpers, errors, validation primitives.
export const env = (k: string): string | undefined => process.env[k] || undefined

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string>) { super(message) }
}
export const bad = (message: string, fields?: Record<string, string>) => new HttpError(400, 'validation_error', message, fields)
export const forbidden = (m = 'You do not have access to this.') => new HttpError(403, 'forbidden', m)
export const notFound = (m = 'Not found.') => new HttpError(404, 'not_found', m)
export const conflict = (m: string, code = 'conflict') => new HttpError(409, code, m)

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })
export const errJson = (e: HttpError) => json({ error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) } }, e.status)

export const USERNAME_RE = /^[a-z][a-z0-9_]{2,19}$/
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/
export const CODE_RE = /^\d{6}$/
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/

export const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const strOrNull = (v: unknown, max = 500): string | null => str(v, max) || null
export const strArr = (v: unknown, max = 20, len = 120): string[] => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : [])
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v
export const mustUuid = (v: unknown): string => { if (typeof v !== 'string' || !UUID_RE.test(v)) throw notFound(); return v }
export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

// GS1 check digit for UPC-A (12) / EAN-13 (13).
export function validUpc(s: string): boolean {
  if (!/^\d{12,13}$/.test(s)) return false
  const d = s.split('').map(Number), check = d.pop()!
  const sum = d.reverse().reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}
