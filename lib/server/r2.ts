// Cloudflare R2 (S3 API) presigned URLs, SigV4, no SDK. Files are stored separately from the app database.
import { createHmac, createHash } from 'node:crypto'
import { env } from './http'

const hmac = (k: string | Buffer, s: string) => createHmac('sha256', k).update(s).digest()
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

export function r2Config() {
  const c = { account: env('R2_ACCOUNT_ID'), keyId: env('R2_ACCESS_KEY_ID'), secret: env('R2_SECRET_ACCESS_KEY'), bucket: env('R2_BUCKET'), endpoint: env('R2_ENDPOINT') }
  const missing = Object.entries({ R2_ACCOUNT_ID: c.account, R2_ACCESS_KEY_ID: c.keyId, R2_SECRET_ACCESS_KEY: c.secret, R2_BUCKET: c.bucket }).filter(([, v]) => !v).map(([k]) => k)
  return { ...c, missing }
}
export type R2Cfg = ReturnType<typeof r2Config>

// For PUT the Content-Type is signed, so the browser must send exactly that header.
export function presign({ method, key, expires = 900, contentType, now = new Date(), cfg = r2Config() }: { method: 'GET' | 'PUT' | 'HEAD' | 'DELETE'; key: string; expires?: number; contentType?: string; now?: Date; cfg?: R2Cfg }) {
  const host = cfg.endpoint ? new URL(cfg.endpoint).host : `${cfg.account}.r2.cloudflarestorage.com`
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const date = amz.slice(0, 8), scope = `${date}/auto/s3/aws4_request`
  const path = `/${cfg.bucket}/${key.split('/').map(enc).join('/')}`
  const signed = contentType ? 'content-type;host' : 'host'
  const qp: Record<string, string> = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${cfg.keyId}/${scope}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': signed }
  const qs = Object.keys(qp).sort().map((k) => `${enc(k)}=${enc(qp[k])}`).join('&')
  const canon = [method, path, qs, (contentType ? `content-type:${contentType}\n` : '') + `host:${host}\n`, signed, 'UNSIGNED-PAYLOAD'].join('\n')
  const sts = ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n')
  const k = hmac(hmac(hmac(hmac('AWS4' + cfg.secret, date), 'auto'), 's3'), 'aws4_request')
  const proto = cfg.endpoint ? new URL(cfg.endpoint).protocol : 'https:'
  return `${proto}//${host}${path}?${qs}&X-Amz-Signature=${createHmac('sha256', k).update(sts).digest('hex')}`
}

export async function headObject(key: string, cfg = r2Config()) {
  const r = await fetch(presign({ method: 'HEAD', key, cfg }), { method: 'HEAD', signal: AbortSignal.timeout(10_000) })
  if (!r.ok) return null
  return { size: Number(r.headers.get('content-length') ?? 0), type: r.headers.get('content-type') ?? '' }
}
// Read the first `bytes` of an object (magic bytes, image headers).
export async function readHead(key: string, bytes: number, cfg = r2Config()): Promise<Buffer | null> {
  const r = await fetch(presign({ method: 'GET', key, cfg }), { headers: { Range: `bytes=0-${bytes - 1}` }, signal: AbortSignal.timeout(15_000) })
  if (!r.ok && r.status !== 206) return null
  return Buffer.from(await r.arrayBuffer()).subarray(0, bytes)
}
export async function deleteObject(key: string, cfg = r2Config()) {
  await fetch(presign({ method: 'DELETE', key, cfg }), { method: 'DELETE', signal: AbortSignal.timeout(10_000) }).catch(() => {}) // best effort
}
