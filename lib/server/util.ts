import { sendPush } from './push'
import { db, q, q1, type Db, type Row } from './db'
import { HttpError } from './http'

// DB-backed fixed-window rate limit (shared across serverless instances).
export async function limit(key: string, max: number, windowSec: number) {
  const ws = new Date(Math.floor(Date.now() / (windowSec * 1000)) * windowSec * 1000)
  const r = await q1(`INSERT INTO rate_limits (key, window_start) VALUES ($1,$2) ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1 RETURNING count`, [key, ws])
  if (r && r.count > max) throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again later.')
}
export const audit = (actorId: string | null, action: string, target = '', meta: Record<string, unknown> = {}, ip: string | null = null, d: Db = db) =>
  d.q(`INSERT INTO audit_log (actor_id, action, target, meta, ip) VALUES ($1,$2,$3,$4,$5)`, [actorId, action, target, JSON.stringify(meta), ip])
export const notify = async (userId: string, title: string, body: string, resourceId: string | null = null, d: Db = db) => {
  const r = await d.q(`INSERT INTO notifications (user_id, title, body, resource_id) VALUES ($1,$2,$3,$4)`, [userId, title, body, resourceId])
  void sendPush(userId, title, body, resourceId ? { resourceId } : {}) // best-effort, off unless EXPO_PUSH_ENABLED=1
  return r
}
export async function setting<T>(key: string, fallback: T, d: Db = db): Promise<T> {
  const r = await d.q1(`SELECT value FROM settings WHERE key=$1`, [key]); return r ? (r.value as T) : fallback
}
export const latestFx = (d: Db = db) => d.q1(`SELECT usd_to_ngn_kobo AS rate, effective_at FROM fx_rates ORDER BY effective_at DESC, id DESC LIMIT 1`)
export const balanceOf = async (uid: string, d: Db = db) => Number((await d.q1(`SELECT COALESCE(SUM(amount_cents),0)::bigint AS b FROM ledger WHERE user_id=$1`, [uid]))!.b)
export const kobo = (cents: number, rate: number) => Math.round((cents * rate) / 100)

// Largest holder gets the leftover cents so allocations always add up exactly. Ties break by input order.
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!weights.length || sum <= 0) return []
  const out = weights.map((w) => Math.floor((total * w) / sum))
  let left = total - out.reduce((a, b) => a + b, 0)
  let big = 0; weights.forEach((w, i) => { if (w > weights[big]) big = i })
  out[big] += left
  return out
}
export type { Row, Db }
export { q, q1 }
