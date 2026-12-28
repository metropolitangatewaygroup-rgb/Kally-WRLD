// Kally Credits (KC). Whole-KC integers. Every movement is a kc_ledger row under a unique kc_operations key, so retries and
// duplicate webhooks are no-ops. Spend order: soonest-expiring lot first, never-expiring (purchased) last.
import { HttpError } from './http'
import { setting, latestFx } from './util'
import type { Db } from './db'

export const KC_TRACK_LIMITS = { single: [1, 3], ep: [4, 7], album: [8, 29] } as const
export const kcCostFor = (trackCount: number) => trackCount // 1 KC per track; format decides the allowed range, not the price

export const balanceKc = async (d: Db, uid: string) =>
  Number((await d.q1(`SELECT COALESCE(SUM(remaining),0)::int AS b FROM kc_lots WHERE user_id=$1 AND (expires_at IS NULL OR expires_at > now())`, [uid]))!.b)

async function begin(d: Db, idemKey: string, uid: string, kind: string, ids: { releaseId?: string | null; paymentId?: string | null } = {}) {
  return d.q1(`INSERT INTO kc_operations (idem_key, user_id, kind, release_id, payment_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (idem_key) DO NOTHING RETURNING id`, [idemKey, uid, kind, ids.releaseId ?? null, ids.paymentId ?? null])
}

// Returns false when this idempotency key was already applied.
export async function grantKc(d: Db, a: { userId: string; qty: number; source: 'purchase' | 'membership' | 'refund' | 'conversion' | 'promo' | 'adjustment'; reason: 'purchase' | 'membership_grant' | 'refund' | 'royalty_conversion' | 'promo' | 'adjustment'; expiresAt?: Date | null; idemKey: string; paymentId?: string | null; releaseId?: string | null; actorId?: string | null; memo?: string; refundOf?: string | null }) {
  if (!Number.isInteger(a.qty) || a.qty <= 0) throw new HttpError(400, 'validation_error', 'KC amount must be a positive whole number.')
  const op = await begin(d, a.idemKey, a.userId, a.reason, { paymentId: a.paymentId, releaseId: a.releaseId })
  if (!op) return false
  const lot = (await d.q1(`INSERT INTO kc_lots (user_id, source, granted, remaining, expires_at) VALUES ($1,$2,$3,$3,$4) RETURNING id`, [a.userId, a.source, a.qty, a.expiresAt ?? null]))!
  await d.q(`INSERT INTO kc_ledger (operation_id, user_id, lot_id, delta, reason, refund_of, actor_id, memo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [op.id, a.userId, lot.id, a.qty, a.reason, a.refundOf ?? null, a.actorId ?? null, a.memo ?? ''])
  return true
}

export async function spendKc(d: Db, a: { userId: string; qty: number; reason: 'spend' | 'royalty_conversion' | 'adjustment'; idemKey: string; releaseId?: string | null; actorId?: string | null; memo?: string }) {
  if (!Number.isInteger(a.qty) || a.qty <= 0) throw new HttpError(400, 'validation_error', 'KC amount must be a positive whole number.')
  const op = await begin(d, a.idemKey, a.userId, a.reason, { releaseId: a.releaseId })
  if (!op) return { applied: false as const }
  const lots = await d.q(`SELECT id, remaining FROM kc_lots WHERE user_id=$1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now()) ORDER BY expires_at NULLS LAST, created_at, id FOR UPDATE`, [a.userId])
  let need = a.qty; const spentRows: { lot: string; take: number }[] = []
  for (const l of lots) { if (need <= 0) break; const take = Math.min(need, Number(l.remaining)); spentRows.push({ lot: l.id, take }); need -= take }
  if (need > 0) throw new HttpError(402, 'insufficient_kc', `You need ${a.qty} KC but have ${a.qty - need}. Buy more KC to continue.`)
  for (const s of spentRows) {
    await d.q(`UPDATE kc_lots SET remaining = remaining - $2 WHERE id=$1`, [s.lot, s.take])
    await d.q(`INSERT INTO kc_ledger (operation_id, user_id, lot_id, delta, reason, actor_id, memo) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [op.id, a.userId, s.lot, -s.take, a.reason, a.actorId ?? null, a.memo ?? ''])
  }
  return { applied: true as const }
}

// Admin refund: returns exactly what a release spent as a never-expiring lot, linked to the spend rows. Once per release.
export async function refundRelease(d: Db, releaseId: string, actorId: string, memo: string) {
  const rel = await d.q1(`SELECT id, owner_id, kc_cost, kc_refunded_at FROM releases WHERE id=$1 AND paid_via='kc' FOR UPDATE`, [releaseId])
  if (!rel || !rel.kc_cost) throw new HttpError(404, 'not_found', 'No KC payment found for this release.')
  if (rel.kc_refunded_at) throw new HttpError(409, 'already_refunded', 'This release was already refunded.')
  const spends = await d.q(`SELECT l.id, -l.delta AS qty FROM kc_ledger l JOIN kc_operations o ON o.id=l.operation_id WHERE o.idem_key=$1 AND l.reason='spend' ORDER BY l.id`, [`release:${releaseId}:spend`])
  const total = spends.reduce((s, r) => s + Number(r.qty), 0)
  if (total !== Number(rel.kc_cost)) throw new HttpError(500, 'internal', 'Spend records do not match the release cost.')
  const op = await begin(d, `release:${releaseId}:refund`, rel.owner_id, 'refund', { releaseId })
  if (!op) throw new HttpError(409, 'already_refunded', 'This release was already refunded.')
  const lot = (await d.q1(`INSERT INTO kc_lots (user_id, source, granted, remaining, expires_at) VALUES ($1,'refund',$2,$2,NULL) RETURNING id`, [rel.owner_id, total]))!
  for (const s of spends) await d.q(`INSERT INTO kc_ledger (operation_id, user_id, lot_id, delta, reason, refund_of, actor_id, memo) VALUES ($1,$2,$3,$4,'refund',$5,$6,$7)`, [op.id, rel.owner_id, lot.id, Number(s.qty), s.id, actorId, memo])
  await d.q(`UPDATE releases SET kc_refunded_at=now() WHERE id=$1`, [releaseId])
  return { kc: total, userId: rel.owner_id as string }
}

export async function expireLots(d: Db) {
  const lots = await d.q(`SELECT id, user_id, remaining FROM kc_lots WHERE remaining > 0 AND expires_at IS NOT NULL AND expires_at <= now() FOR UPDATE SKIP LOCKED`)
  let n = 0
  for (const l of lots) {
    const op = await begin(d, `expire:${l.id}`, l.user_id, 'expiry'); if (!op) continue
    await d.q(`UPDATE kc_lots SET remaining=0 WHERE id=$1`, [l.id])
    await d.q(`INSERT INTO kc_ledger (operation_id, user_id, lot_id, delta, reason, memo) VALUES ($1,$2,$3,$4,'expiry','Expired')`, [op.id, l.user_id, l.id, -Number(l.remaining)]); n++
  }
  return n
}

export async function activeMembership(d: Db, uid: string) {
  return d.q1(`SELECT id, period, starts_at, expires_at FROM memberships WHERE user_id=$1 AND expires_at > now() ORDER BY expires_at DESC LIMIT 1`, [uid])
}

export async function priceFor(d: Db, currency: string) {
  const p = await d.q1(`SELECT currency, kc_minor FROM kc_prices WHERE currency=$1 AND active`, [currency])
  if (!p) throw new HttpError(400, 'validation_error', 'That currency is not available.', { currency: 'unsupported' })
  return { currency: p.currency as string, kcMinor: Number(p.kc_minor) }
}

// Label seat discount applies to the membership fee only, never to KC. Seats = accepted roster artists.
export async function membershipQuote(d: Db, user: { id: string; role: string }, currency: string, period: 'monthly' | 'annual') {
  const row = await d.q1(`SELECT m.amount_minor FROM membership_prices m JOIN kc_prices k ON k.currency=m.currency AND k.active WHERE m.currency=$1 AND m.period=$2`, [currency, period])
  if (!row) throw new HttpError(400, 'validation_error', 'Membership is not available in that currency.', { currency: 'unsupported' })
  const list = Number(row.amount_minor)
  let seats = 0, percent = 0
  if (user.role === 'label') {
    seats = Number((await d.q1(`SELECT count(*)::int AS n FROM roster WHERE label_id=$1 AND status='accepted'`, [user.id]))!.n)
    const tiers = (await setting<{ seats: number; percent: number }[]>('label_discount_tiers', [], d)).sort((a, b) => b.seats - a.seats)
    percent = tiers.find((t) => seats >= t.seats)?.percent ?? 0
  }
  const amount = list - Math.floor((list * percent) / 100)
  const grant = user.role === 'label' ? 0 : Number(await setting<number>(period === 'monthly' ? 'kc_grant_monthly' : 'kc_grant_annual', period === 'monthly' ? 1 : 10, d))
  return { list, amount, percent, seats, grant }
}

// Royalty -> KC at the admin FX rate: whole KC only, remainder stays in royalties. Rounded up in cents so Kally never under-collects.
export async function centsPerKc(d: Db) {
  const fx = await latestFx(d); if (!fx) throw new HttpError(503, 'no_rate', 'Conversion is paused: no exchange rate has been set yet.')
  const ngn = await d.q1(`SELECT kc_minor FROM kc_prices WHERE currency='NGN' AND active`); if (!ngn) throw new HttpError(503, 'no_rate', 'Conversion is paused: no NGN KC price is set.')
  return Math.ceil((Number(ngn.kc_minor) * 100) / Number(fx.rate))
}
