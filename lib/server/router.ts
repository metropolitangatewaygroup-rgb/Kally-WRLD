import { HttpError, errJson, json, forbidden, env } from './http'
import { q1, type Row } from './db'
import { readSession } from './session'
import { setting } from './util'
import { r2Config } from './r2'
import { paystackConfigured } from './paystack'
import { bankKeyConfigured } from './crypto'
import type { Role } from './views'

export type Auth = 'public' | 'optional' | 'user' | 'webhook' | 'cron' | Role[]
export type Ctx = { req: Request; url: URL; params: Record<string, string>; query: URLSearchParams; body: Record<string, any>; raw: string; user: Row | null; ip: string }
export type Route = [method: string, pattern: string, auth: Auth, handler: (c: Ctx) => Promise<unknown>]

export const clientIp = (req: Request) => req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'

const OPEN_DURING_MAINTENANCE = /^\/api\/(auth\/|me$|health$|plans$|stores$|settings$|workspaces$|onboarding$|billing\/webhook$|iap\/webhook$)/
let maint = { v: false, t: 0 }
const maintenance = async () => {
  if (Date.now() - maint.t > (process.env.KALLY_TEST ? 0 : 15_000)) maint = { v: (await setting<boolean>('maintenance', false)) === true, t: Date.now() }
  return maint.v
}

export async function health() {
  const s = r2Config()
  const fx = await q1(`SELECT 1 FROM fx_rates LIMIT 1`).catch(() => null)
  const missing = {
    auth: (env('SESSION_SECRET')?.length ?? 0) >= 32 ? [] : ['SESSION_SECRET (32+ chars)'],
    email: env('RESEND_API_KEY') && env('RESEND_EMAIL_DOMAIN') ? [] : ['RESEND_API_KEY', 'RESEND_EMAIL_DOMAIN'],
    storage: s.missing,
    payments: [...(paystackConfigured() ? [] : ['PAYSTACK_SECRET_KEY']), ...(env('APP_URL') ? [] : ['APP_URL'])],
    admin: env('KALLY_ADMIN_EMAILS') ? [] : ['KALLY_ADMIN_EMAILS'],
    payouts: [...(fx ? [] : ['USD to NGN rate (set it in Admin > FX & settings)']), ...(bankKeyConfigured() ? [] : ['BANK_ENC_KEY (32 bytes, 64 hex)'])],
    cron: env('CRON_SECRET') ? [] : ['CRON_SECRET'],
  }
  return { ok: true, mode: 'live', configured: Object.fromEntries(Object.entries(missing).map(([k, v]) => [k, v.length === 0])), missing }
}

export function compile(routes: Route[]) {
  return routes.map(([method, pattern, auth, handler]) => ({ method, auth, handler, re: new RegExp('^' + pattern.replace(/:([A-Za-z]+)/g, '(?<$1>[^/]+)') + '$') }))
}

export function makeHandler(table: ReturnType<typeof compile>) {
  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    try {
      let route: (typeof table)[number] | undefined, params: Record<string, string> = {}
      for (const r of table) { if (r.method !== req.method) continue; const m = r.re.exec(path); if (m) { route = r; params = { ...(m.groups ?? {}) }; break } }
      if (!route) throw new HttpError(404, 'not_found', 'Not found.')
      const level = route.auth
      const unsafe = !['GET', 'HEAD'].includes(req.method)

      // Cookie-authenticated browser calls must come from our own origin. Webhook and cron are server-to-server.
      if (unsafe && level !== 'webhook' && level !== 'cron') {
        const origin = req.headers.get('origin')
        const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
        if (origin) { let oh = ''; try { oh = new URL(origin).host } catch {} if (!host || oh !== host) throw forbidden('Cross-origin requests are not allowed.') }
      }

      let user: Row | null = null
      if (level !== 'public' && level !== 'webhook' && level !== 'cron') {
        const s = readSession(req)
        user = s ? await q1(`SELECT * FROM users WHERE id=$1`, [s.uid]).catch(() => null) : null
        if (user && Number(user.session_version) !== s?.version) user = null
        if (level !== 'optional' && !user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.')
        if (user && user.status !== 'active') {
          if (level === 'optional') user = null
          else throw new HttpError(403, 'suspended', 'This account is suspended.')
        }
        if (user && Array.isArray(level) && !level.includes(user.role)) throw forbidden()
        if (user && !user.onboarded && !/^\/api\/(auth\/|me$|workspaces$|onboarding$)/.test(path)) throw new HttpError(403, 'onboarding_required', 'Finish setting up your workspace to continue.')
      }
      if (user && user.role !== 'admin' && user.role !== 'staff' && !OPEN_DURING_MAINTENANCE.test(path) && (await maintenance())) throw new HttpError(503, 'maintenance', 'Kally is down for maintenance. Back shortly.')

      let body: Record<string, any> = {}, raw = ''
      if (unsafe) {
        raw = await req.text()
        const bodyLimit = /^\/api\/admin\/statements\/(dry-run|commit)$/.test(path) ? 32_000_000 : 2_000_000
        if (raw.length > bodyLimit) throw new HttpError(413, 'too_large', 'Request body too large.')
        if (level !== 'webhook' && raw) {
          try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'bad_json', 'Invalid JSON body.') }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_json', 'Invalid JSON body.')
        }
      }
      const out = await route.handler({ req, url, params, query: url.searchParams, body, raw, user, ip: clientIp(req) })
      if (out instanceof Response) return out
      return json(out ?? { ok: true })
    } catch (e: any) {
      if (e instanceof HttpError) return errJson(e)
      console.error('api error:', req.method, path, e?.name, e?.code ?? '', String(e?.message ?? '').slice(0, 200)) // never log bodies, tokens or emails
      return errJson(new HttpError(500, 'internal', 'Something went wrong.'))
    }
  }
}
