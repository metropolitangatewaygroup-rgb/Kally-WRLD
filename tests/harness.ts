// Test harness: real Postgres, real route handlers, mocked network (Resend, Paystack, R2).
import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import pg from 'pg'
import { check } from './contract'

Object.assign(process.env, {
  KALLY_TEST: '1', SESSION_SECRET: 's'.repeat(40), APP_URL: 'https://kally.test',
  RESEND_API_KEY: 're_test_key', RESEND_EMAIL_DOMAIN: 'kally.test',
  R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'AKID', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: 'kally',
  INTEGRATION_ENCRYPTION_KEY: 'i'.repeat(40),
  PAYSTACK_SECRET_KEY: 'sk_test_abc', BANK_ENC_KEY: 'ab'.repeat(32), KALLY_ADMIN_EMAILS: 'admin@kally.test', CRON_SECRET: 'cron-secret-123', REVENUECAT_WEBHOOK_SECRET: 'rc-secret-xyz',
})
const DB = 'postgres://postgres@localhost:54329'

export const sentCodes = new Map<string, string>()
export const sentMarketingBatches: any[][] = []
export const objects = new Map<string, { buf: Buffer; type: string }>()
export const paystack = { cur: new Map<string, string>(), inits: new Map<string, number>(), state: new Map<string, string>(), resolveName: 'ADA OKAFOR' }
const takenNames = new Set<string>()
let adminJar: Jar | null = null
let rawFetch: typeof fetch
const j = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } })

export async function setup() {
  adminJar = null
  const admin = new pg.Pool({ connectionString: `${DB}/postgres`, max: 1 })
  await admin.query('DROP DATABASE IF EXISTS kally_it'); await admin.query('CREATE DATABASE kally_it'); await admin.end()
  const pool = new pg.Pool({ connectionString: `${DB}/kally_it`, max: 8 })
  for (const file of readdirSync('db/migrations').filter((name) => name.endsWith('.sql')).sort()) await pool.query(readFileSync(`db/migrations/${file}`, 'utf8'))
  await pool.query(`UPDATE settings SET value='"legacy"' WHERE key='billing_mode'`) // old suites exercise the per-release plan flow; the KC suite switches back
  await pool.query(`INSERT INTO settings (key, value) VALUES ('beta_invite_limit','100') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`)
  ;(globalThis as any).__KALLY_POOL = pool
  rawFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input)); const method = (init.method ?? 'GET').toUpperCase()
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : {}
    if (url.host === 'api.resend.com' && url.pathname === '/emails/batch') {
      if (init.headers?.authorization !== 'Bearer re_test_key') return j({ error: 'unauthorized' }, 401)
      sentMarketingBatches.push(body)
      return j({ data: body.map(() => ({ id: randomUUID() })) }, 200)
    }
    if (url.host === 'api.resend.com' && url.pathname === '/emails') {
      if (init.headers?.authorization !== 'Bearer re_test_key') return j({ error: 'unauthorized' }, 401)
      const email = Array.isArray(body.to) ? String(body.to[0]) : String(body.to)
      const code = /\n\n(\d{6})\n\nEnter this six-digit code/i.exec(String(body.text ?? ''))?.[1]
      if (email && code) sentCodes.set(email.toLowerCase(), code)
      return j({ id: randomUUID() }, 200)
    }
    if (url.host === 'api.paystack.co') {
      if (url.pathname === '/transaction/initialize') { paystack.inits.set(body.reference, body.amount); paystack.cur.set(body.reference, body.currency ?? 'NGN'); return j({ status: true, data: { authorization_url: `https://checkout.paystack.test/${body.reference}`, reference: body.reference } }) }
      if (url.pathname.startsWith('/transaction/verify/')) { const ref = url.pathname.split('/').pop()!; const st = paystack.state.get(ref) ?? 'success'; return j({ status: true, data: { status: st, currency: paystack.cur.get(ref) ?? 'NGN', amount: paystack.inits.get(ref) ?? 0, id: 9000 + paystack.inits.size } }) }
      if (url.pathname === '/bank') return j({ status: true, data: [{ code: '058', name: 'GTBank' }, { code: '044', name: 'Access Bank' }] })
      if (url.pathname === '/bank/resolve') return url.searchParams.get('account_number') === '0000000000' ? j({ status: false, message: 'no' }, 422) : j({ status: true, data: { account_name: paystack.resolveName } })
    }
    if (url.host === 'acct.r2.cloudflarestorage.com') {
      const key = decodeURIComponent(url.pathname.replace(/^\/kally\//, '')); const o = objects.get(key)
      if (method === 'PUT') { objects.set(key, { buf: Buffer.from(init.body ?? ''), type: init.headers?.['Content-Type'] ?? '' }); return new Response(null, { status: 200 }) }
      if (method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }) }
      if (!o) return new Response(null, { status: 404 })
      if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(o.buf.length), 'content-type': o.type } })
      const m = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range ?? '')
      return new Response(m ? o.buf.subarray(Number(m[1]), Number(m[2]) + 1) : o.buf, { status: m ? 206 : 200 })
    }
    throw new Error(`unmocked fetch ${method} ${url}`)
  }) as any
  return pool
}
export const teardown = async () => { if (rawFetch) globalThis.fetch = rawFetch; const pool = (globalThis as any).__KALLY_POOL; if (pool) await pool.end() }

export type Jar = { cookie: string }
export async function call(method: string, path: string, body?: unknown, jar?: Jar, headers: Record<string, string> = {}) {
  if (method === 'POST' && path === '/api/auth/signup' && body && typeof body === 'object' && !('invite_code' in body) && adminJar) {
    const issued = await call('POST', '/api/admin/beta-invites', { count: 1 }, adminJar)
    if (issued.status !== 200) throw new Error(`invite issuance ${issued.status} ${JSON.stringify(issued.data)}`)
    body = { ...body, invite_code: issued.data.codes[0] }
  }
  const { makeHandler, compile } = await import('@/lib/server/router')
  const mods = await Promise.all(['auth', 'releases', 'billing', 'royalties', 'staff', 'admin', 'integrations', 'misc', 'marketing', 'contracts', 'referrals', 'assistant', 'kc'].map((m) => import(`@/lib/server/routes/${m}`)))
  const handle = (call as any).h ??= makeHandler(compile(mods.flatMap((m) => m.routes)))
  const raw = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  const res: Response = await handle(new Request(`https://kally.test${path}`, { method, headers: { ...(raw ? { 'content-type': 'application/json' } : {}), ...(jar?.cookie ? { cookie: jar.cookie } : {}), ...headers }, body: raw }))
  const sc = res.headers.get('set-cookie'); if (jar && sc) jar.cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0]
  const text = await res.text(); let data: any = null; try { data = JSON.parse(text) } catch { data = text }
  check(method, path, res.status, data)
  return { status: res.status, data, res }
}
export const testPassword = 'Test-Password-123!'
export async function signup(email: string, username: string, type: 'artist' | 'label' = 'artist', referralCode?: string) {
  const jar: Jar = { cookie: '' }
  const start = await call('POST', '/api/auth/signup', { email, username, password: testPassword, ...(referralCode ? { referral_code: referralCode } : {}) })
  if (start.status !== 200) throw new Error(`signup ${start.status} ${JSON.stringify(start.data)}`)
  const code = sentCodes.get(email.toLowerCase())
  if (!code) throw new Error('Resend test transport did not capture a verification code.')
  const verify = await call('POST', '/api/auth/verify-email', { email, code }, jar)
  if (verify.status !== 200) throw new Error(`verify-email ${verify.status} ${JSON.stringify(verify.data)}`)
  if (email.toLowerCase() === 'admin@kally.test') adminJar = jar
  if (!verify.data.onboarded) {
    const workspace = await call('POST', '/api/workspaces', { name: username }, jar)
    if (workspace.status !== 200) throw new Error(`workspace ${workspace.status} ${JSON.stringify(workspace.data)}`)
    const onboard = await call('POST', '/api/onboarding', { account_type: type, display_name: username }, jar)
    if (onboard.status !== 200) throw new Error(`onboarding ${onboard.status} ${JSON.stringify(onboard.data)}`)
    verify.data.user = onboard.data.user
  }
  return { jar, user: verify.data.user }
}
export const webhookSig = (raw: string) => createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(raw).digest('hex')

// A 3000x3000 PNG header padded to `size`, and a minimal WAV header padded to `size`.
export function png(w = 3000, h = 3000, size = 400_000) { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b }
export function wav(size = 100_000) { const b = Buffer.alloc(size); b.write('RIFF', 0); b.writeUInt32LE(size - 8, 4); b.write('WAVE', 8); return b }
export const keyFromUrl = (u: string) => decodeURIComponent(new URL(u).pathname.replace(/^\/kally\//, ''))
export function upc12(base11 = '03600029145') { const d = base11.split('').map(Number); const s = d.reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0); return base11 + ((10 - (s % 10)) % 10) }
export const newId = randomUUID
