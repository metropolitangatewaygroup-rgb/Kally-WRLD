// KC wallet, KC and membership checkout (Paystack, per currency), pay-with-KC, royalty conversion, admin controls.
import { timingSafeEqual } from 'node:crypto'
import { q, q1, tx, db } from '../db'
import { HttpError, bad, conflict, notFound, forbidden, str, env, mustUuid, isObj } from '../http'
import { limit, audit, notify, setting, latestFx, balanceOf } from '../util'
import { releaseView } from '../views'
import { isEditable, submitRelease } from '../submission'
import { balanceKc, activeMembership, priceFor, membershipQuote, grantKc, spendKc, refundRelease, expireLots, centsPerKc } from '../kc'
import { reservePayment, failReservedPayment } from './billing'
import { loadRelease } from './releases'
import * as ps from '../paystack'
import { applyStoreEvent, validWebhookAuth } from '../iap'
import { json } from '../http'
import type { Route } from '../router'

const BUYERS = ['artist', 'label', 'admin'] as const
type Buyer = 'artist' | 'label' | 'admin'
const buyers = BUYERS as unknown as Buyer[]
const A = ['admin'] as ('admin')[]

async function startCheckout(u: any, url: URL, ip: string, reservation: any, currency: string, metadata: Record<string, unknown>) {
  const reference = reservation.payment.reference as string
  const base = (env('APP_URL') ?? url.origin).replace(/\/$/, '')
  let init
  try { init = await ps.initialize({ email: u.email, amountKobo: reservation.amountKobo, reference, currency, callbackUrl: `${base}/app/payment/return?reference=${reference}`, metadata: { user_id: u.id, ...metadata } }) }
  catch (e) { await failReservedPayment(reference); throw e }
  if (!init.ok || !init.data?.authorization_url) { await failReservedPayment(reference); throw new HttpError(502, 'upstream', 'Could not start the payment. Try again.') }
  await q(`UPDATE payments SET checkout_url=$2, checkout_reserving=false WHERE reference=$1 AND status='pending'`, [reference, init.data.authorization_url])
  await audit(u.id, 'payment.init', reference, { ...metadata, currency, discount_kobo: reservation.discountKobo }, ip)
  return { authorizationUrl: init.data.authorization_url as string, reference, currency, amount_minor: reservation.amountKobo as number, original_amount_minor: reservation.originalAmountKobo as number, discount_minor: reservation.discountKobo as number }
}

const currencyOf = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : 'NGN')

export const routes: Route[] = [
  ['GET', '/api/kc/prices', 'optional', async () => ({
    items: (await q(`SELECT k.currency, k.kc_minor, k.active, (SELECT amount_minor FROM membership_prices WHERE currency=k.currency AND period='monthly') AS monthly_minor, (SELECT amount_minor FROM membership_prices WHERE currency=k.currency AND period='annual') AS annual_minor FROM kc_prices k WHERE k.active ORDER BY k.currency`)).map((r) => ({ currency: r.currency, kc_minor: Number(r.kc_minor), monthly_minor: r.monthly_minor == null ? null : Number(r.monthly_minor), annual_minor: r.annual_minor == null ? null : Number(r.annual_minor) })),
    billing_mode: await setting<string>('billing_mode', 'kc'),
    grants: { monthly: Number(await setting('kc_grant_monthly', 1)), annual: Number(await setting('kc_grant_annual', 10)) },
    limits: { single: [1, 3], ep: [4, 7], album: [8, 29] },
  })],

  ['GET', '/api/kc/wallet', 'user', async ({ user }) => {
    const u = user!
    const lots = await q(`SELECT id, source, granted, remaining, expires_at, created_at FROM kc_lots WHERE user_id=$1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now()) ORDER BY expires_at NULLS LAST, created_at`, [u.id])
    const ledger = await q(`SELECT id, delta, reason, memo, created_at FROM kc_ledger WHERE user_id=$1 ORDER BY created_at DESC, id DESC LIMIT 100`, [u.id])
    const m = await activeMembership(db, u.id)
    return {
      balance: await balanceKc(db, u.id), lots: lots.map((l) => ({ id: l.id, source: l.source, granted: l.granted, remaining: l.remaining, expires_at: l.expires_at })), ledger,
      membership: m ? { period: m.period, expires_at: m.expires_at } : null,
      entitlements: { assistant: !!m, dashboard: !!m },
    }
  }],

  ['POST', '/api/kc/checkout', buyers, async ({ user, body, url, ip }) => {
    const u = user!
    await limit(`kcco:${u.id}`, 20, 3600)
    const qty = body.qty
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad('Choose between 1 and 500 KC.', { qty: 'range' })
    const currency = currencyOf(body.currency)
    const price = await priceFor(db, currency)
    const discountCode = str(body.discountCode, 12).trim().toUpperCase()
    const reservation = await tx((d) => reservePayment(d, { userId: u.id, purpose: 'kc', releaseId: null, planId: null, priceKobo: qty * price.kcMinor, discountCode, currency, kcQty: qty }))
    return startCheckout(u, url, ip, reservation, currency, { purpose: 'kc', kc_qty: qty })
  }],

  ['POST', '/api/membership/checkout', buyers, async ({ user, body, url, ip }) => {
    const u = user!
    await limit(`mco:${u.id}`, 20, 3600)
    if (!['monthly', 'annual'].includes(body.period)) throw bad('Choose monthly or annual.', { period: 'required' })
    const currency = currencyOf(body.currency)
    const quote = await membershipQuote(db, { id: u.id, role: u.role }, currency, body.period)
    const discountCode = str(body.discountCode, 12).trim().toUpperCase()
    const reservation = await tx((d) => reservePayment(d, { userId: u.id, purpose: 'membership', releaseId: null, planId: null, priceKobo: quote.amount, discountCode, currency, period: body.period }))
    return { ...(await startCheckout(u, url, ip, reservation, currency, { purpose: 'membership', period: body.period })), kc_included: quote.grant, label_discount_percent: quote.percent }
  }],

  // Pay for a release with KC. Atomic: spend + submit commit together or not at all. Idempotent per release.
  ['POST', '/api/releases/:id/pay-kc', buyers, async ({ user, params, ip }) => {
    const u = user!
    const r = await loadRelease(u, params.id, { write: true })
    if (!isEditable(r.status)) throw conflict("This release can't be submitted now.", 'invalid_status')
    await tx(async (d) => {
      const moved = await submitRelease(d, r.id, u.id, 'kc', null)
      if (!moved) throw conflict("This release can't be submitted now.", 'invalid_status')
      await audit(u.id, 'kc.release_paid', r.id, {}, ip, d)
    })
    return { release: await releaseView(r.id), balance: await balanceKc(db, u.id) }
  }],

  // Royalties -> KC. Whole KC only, explicit confirmation, retried requests are no-ops (idempotency_key).
  ['POST', '/api/kc/convert', buyers, async ({ user, body, ip }) => {
    const u = user!
    await limit(`kcv:${u.id}`, 20, 3600)
    const kc = body.kc, key = str(body.idempotency_key, 80)
    if (!Number.isInteger(kc) || kc < 1 || kc > 500) throw bad('Convert between 1 and 500 whole KC.', { kc: 'range' })
    if (body.confirm !== true) throw bad('Confirm the conversion to continue.', { confirm: 'required' })
    if (key.length < 8) throw bad('Missing idempotency key.', { idempotency_key: 'required' })
    const out = await tx(async (d) => {
      await d.q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [u.id]) // same lock as payouts: balance cannot be spent twice
      const per = await centsPerKc(d), cents = per * kc
      if ((await balanceOf(u.id, d)) < cents) throw new HttpError(400, 'insufficient_balance', `You need $${(cents / 100).toFixed(2)} in royalties to convert ${kc} KC.`, { kc: 'balance' })
      const granted = await grantKc(d, { userId: u.id, qty: kc, source: 'conversion', reason: 'royalty_conversion', idemKey: `convert:${u.id}:${key}`, memo: `Converted $${(cents / 100).toFixed(2)} royalties at ${per} cents per KC` })
      if (!granted) return { applied: false, cents: 0 }
      await d.q(`INSERT INTO ledger (user_id, kind, amount_cents, memo) VALUES ($1,'adjustment',$2,$3)`, [u.id, -cents, `Converted to ${kc} KC`])
      await audit(u.id, 'kc.convert', u.id, { kc, cents }, ip, d)
      return { applied: true, cents }
    })
    return { ok: true, applied: out.applied, debited_cents: out.cents, balance: await balanceKc(db, u.id) }
  }],

  // ── admin ──
  ['GET', '/api/admin/kc/prices', A, async () => ({
    items: (await q(`SELECT k.currency, k.kc_minor, k.active, (SELECT amount_minor FROM membership_prices WHERE currency=k.currency AND period='monthly') AS monthly_minor, (SELECT amount_minor FROM membership_prices WHERE currency=k.currency AND period='annual') AS annual_minor FROM kc_prices k ORDER BY k.currency`)).map((r) => ({ currency: r.currency, kc_minor: Number(r.kc_minor), active: r.active, monthly_minor: r.monthly_minor == null ? null : Number(r.monthly_minor), annual_minor: r.annual_minor == null ? null : Number(r.annual_minor) })),
  })],

  // ---- Store in-app purchases (iOS/Android). Credits only ever come from the verified provider webhook, never from the client. ----
  ['GET', '/api/iap/products', 'user', async () => ({
    enabled: (await setting<boolean>('iap_enabled', false)) === true,
    items: (await q(`SELECT product_id, kind, kc_qty, period FROM iap_products WHERE active ORDER BY kind, kc_qty NULLS LAST, period`)),
  })],
  ['POST', '/api/iap/webhook', 'webhook', async ({ raw, req }) => {
    if (!validWebhookAuth(req.headers.get('authorization'))) return json({ error: { code: 'unauthorized', message: 'Invalid credentials.' } }, 401)
    let body: any; try { body = JSON.parse(raw) } catch { return json({ ok: true }) }
    const outcome = await applyStoreEvent(body?.event ?? {})
    return json({ ok: true, outcome })
  }],
  ['GET', '/api/admin/iap/products', A, async () => ({ items: await q(`SELECT * FROM iap_products ORDER BY kind, kc_qty NULLS LAST, period`), review: await q(`SELECT * FROM iap_events WHERE outcome='needs_review' ORDER BY created_at DESC LIMIT 100`) })],
  ['PUT', '/api/admin/iap/products', A, async ({ user, body, ip }) => {
    const id = str(body.product_id, 120).trim(); if (!/^[A-Za-z0-9._-]{3,120}$/.test(id)) throw bad('Enter the store product id.', { product_id: 'invalid' })
    const kind = body.kind
    if (kind !== 'kc_pack' && kind !== 'membership') throw bad('Kind must be kc_pack or membership.', { kind: 'invalid' })
    if (kind === 'kc_pack' && (!Number.isInteger(body.kc_qty) || body.kc_qty < 1 || body.kc_qty > 500)) throw bad('KC quantity must be 1-500.', { kc_qty: 'range' })
    if (kind === 'membership' && body.period !== 'monthly' && body.period !== 'annual') throw bad('Period must be monthly or annual.', { period: 'invalid' })
    await tx(async (d) => {
      await d.q(`INSERT INTO iap_products (product_id, kind, kc_qty, period, active) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (product_id) DO UPDATE SET kind=$2, kc_qty=$3, period=$4, active=$5, updated_at=now()`, [id, kind, kind === 'kc_pack' ? body.kc_qty : null, kind === 'membership' ? body.period : null, body.active !== false])
      await audit(user!.id, 'iap.product_update', id, { kind, kc_qty: body.kc_qty ?? null, period: body.period ?? null }, ip, d)
    })
    return { ok: true }
  }],
  ['PUT', '/api/admin/kc/prices', A, async ({ user, body, ip }) => {
    if (typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)) throw bad('Use a 3-letter currency code such as NGN.', { currency: 'invalid' })
    const posInt = (v: unknown, f: string) => { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 1e12) throw bad('Enter a positive whole amount in the smallest currency unit.', { [f]: 'invalid' }); return v as number }
    const kc = posInt(body.kc_minor, 'kc_minor'), active = body.active !== false
    await tx(async (d) => {
      await d.q(`INSERT INTO kc_prices (currency, kc_minor, active) VALUES ($1,$2,$3) ON CONFLICT (currency) DO UPDATE SET kc_minor=$2, active=$3, updated_at=now()`, [body.currency, kc, active])
      for (const [period, key] of [['monthly', 'monthly_minor'], ['annual', 'annual_minor']] as const) if (body[key] != null) await d.q(`INSERT INTO membership_prices (currency, period, amount_minor) VALUES ($1,$2,$3) ON CONFLICT (currency, period) DO UPDATE SET amount_minor=$3`, [body.currency, period, posInt(body[key], key)])
      await audit(user!.id, 'kc.price_update', body.currency, { kc_minor: kc, active, monthly: body.monthly_minor ?? null, annual: body.annual_minor ?? null }, ip, d)
    })
    return { ok: true }
  }],
  ['POST', '/api/admin/kc/grant', A, async ({ user, body, ip }) => {
    const uid = mustUuid(body.user_id), kc = body.kc, key = str(body.idempotency_key, 80), memo = str(body.memo, 200)
    if (!Number.isInteger(kc) || kc < 1 || kc > 1000) throw bad('Grant between 1 and 1000 KC.', { kc: 'range' })
    if (key.length < 8 || !memo) throw bad('A reason and idempotency key are required.', { memo: 'required' })
    if (!(await q1(`SELECT 1 FROM users WHERE id=$1`, [uid]))) throw notFound('User not found.')
    const applied = await tx(async (d) => {
      const ok = await grantKc(d, { userId: uid, qty: kc, source: 'promo', reason: 'promo', idemKey: `admin-grant:${key}`, actorId: user!.id, memo })
      if (ok) { await audit(user!.id, 'kc.grant', uid, { kc, memo }, ip, d); await notify(uid, 'KC added', `${kc} KC was added to your wallet.`, null, d) }
      return ok
    })
    return { ok: true, applied }
  }],
  ['POST', '/api/admin/releases/:id/refund-kc', A, async ({ user, params, body, ip }) => {
    const memo = str(body.memo, 200) || 'Refunded by Kally'
    const out = await tx(async (d) => {
      const r = await refundRelease(d, mustUuid(params.id), user!.id, memo)
      await audit(user!.id, 'kc.refund', params.id, { kc: r.kc, memo }, ip, d)
      await notify(r.userId, 'KC refunded', `${r.kc} KC was returned to your wallet.`, params.id, d)
      return r
    })
    return { ok: true, kc: out.kc }
  }],

  ['GET', '/api/cron/expire-kc', 'cron', async ({ req }) => {
    const secret = env('CRON_SECRET'), got = req.headers.get('authorization') ?? '', want = `Bearer ${secret}`
    if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) throw forbidden()
    return { ok: true, expired_lots: await tx((d) => expireLots(d)) }
  }],
]
void isObj; void latestFx
