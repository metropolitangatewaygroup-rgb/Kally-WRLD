// Plans, Paystack checkout, verification, webhook, membership credits.
import { randomUUID } from 'node:crypto'
import { q, q1, tx, type Db } from '../db'
import { HttpError, bad, notFound, conflict, str, env, json, mustUuid, UUID_RE } from '../http'
import { limit, audit, notify } from '../util'
import { isStaff, userView, releaseView } from '../views'
import { submitRelease, validateRelease, planFor, isEditable } from '../submission'
import { grantKc, activeMembership, membershipQuote } from '../kc'
import { setting } from '../util'
import { loadRelease } from './releases'
import * as ps from '../paystack'
import type { Route } from '../router'

const BUYERS = ['artist', 'label', 'admin'] as const

// Idempotent: only the first caller flips pending/failed -> success and applies the effect. Amount must equal what we charged.
export async function applyPayment(reference: string, amountKobo: number, paystackId: unknown) {
  return tx(async (d: Db) => {
    const p = await d.q1(`UPDATE payments SET status='success', paid_at=now(), paystack_id=$3 WHERE reference=$1 AND status IN ('pending','failed') AND amount_kobo=$2 RETURNING *`, [reference, amountKobo, String(paystackId ?? '')])
    if (!p) return null
    if (p.discount_code_id) {
      const redeemed = await d.q1(`UPDATE discount_codes SET redeemed_payment_id=$2, redeemed_at=now(), reserved_payment_id=NULL
        WHERE id=$1 AND reserved_payment_id=$2 AND redeemed_payment_id IS NULL AND disabled_at IS NULL RETURNING id`, [p.discount_code_id, p.id])
      if (!redeemed) throw conflict('The discount reservation is no longer valid.', 'discount_unavailable')
    }
    await d.q(`UPDATE referral_attributions SET converted_at=COALESCE(converted_at, now()) WHERE referred_user_id=$1 AND verified_at IS NOT NULL`, [p.user_id])
    if (p.purpose === 'release' && p.release_id) {
      const moved = await submitRelease(d, p.release_id, p.user_id, 'payment', p.id).catch(async (e) => {
        if (!(e instanceof HttpError)) throw e
        // Money was taken but the draft changed after checkout and no longer validates. Keep the payment, tell the owner to fix and resubmit.
        await d.q(`UPDATE releases SET paid_via='payment', payment_id=$2 WHERE id=$1 AND status IN ('draft','needs_changes')`, [p.release_id, p.id])
        await notify(p.user_id, 'Payment received. Action needed', `${e.message} Fix it and submit your release.`, p.release_id, d)
        return false
      })
      void moved
      const rel = await d.q1(`SELECT status, payment_id FROM releases WHERE id=$1`, [p.release_id])
      if (rel && !isEditable(rel.status) && rel.payment_id !== p.id) {
        // Release already moved on (for example paid twice). Flag for a refund.
        await audit(null, 'payment.duplicate', p.reference, { release_id: p.release_id, amount_kobo: p.amount_kobo }, null, d)
        await notify(p.user_id, 'Duplicate payment', 'We received a second payment for a release that was already paid. Support will refund it.', p.release_id, d)
      }
    } else if (p.purpose === 'kc') {
      await grantKc(d, { userId: p.user_id, qty: Number(p.kc_qty), source: 'purchase', reason: 'purchase', idemKey: `payment:${p.id}:kc`, paymentId: p.id, memo: `Purchased ${p.kc_qty} KC (${p.reference})` })
    } else if (p.purpose === 'membership') {
      const owner = (await d.q1(`SELECT id, role FROM users WHERE id=$1 FOR UPDATE`, [p.user_id]))!
      const cur = await activeMembership(d, p.user_id), start = cur ? new Date(cur.expires_at) : new Date()
      const end = new Date(start); if (p.membership_period === 'annual') end.setUTCFullYear(end.getUTCFullYear() + 1); else end.setUTCMonth(end.getUTCMonth() + 1)
      await d.q(`INSERT INTO memberships (user_id, period, starts_at, expires_at, payment_id) VALUES ($1,$2,$3,$4,$5)`, [p.user_id, p.membership_period, start, end, p.id])
      const grant = owner.role === 'label' ? 0 : Number(await setting<number>(p.membership_period === 'annual' ? 'kc_grant_annual' : 'kc_grant_monthly', p.membership_period === 'annual' ? 10 : 1, d))
      if (grant > 0) {
        const days = Number(await setting<number>('kc_monthly_expiry_days', 90, d))
        const expires = p.membership_period === 'annual' ? end : new Date(Date.now() + days * 864e5) // annual KC lasts the term; monthly KC 90 days
        await grantKc(d, { userId: p.user_id, qty: grant, source: 'membership', reason: 'membership_grant', expiresAt: expires, idemKey: `payment:${p.id}:membership`, paymentId: p.id, memo: `${p.membership_period} membership` })
      }
    } else if (p.purpose === 'plan') {
      const plan = (await d.q1(`SELECT * FROM plans WHERE id=$1`, [p.plan_id]))!
      const days = Number(plan.entitlements?.membership_days ?? 365), credits = Number(plan.entitlements?.release_credits ?? 0)
      const u = (await d.q1(`SELECT plan_expires_at, credits FROM users WHERE id=$1 FOR UPDATE`, [p.user_id]))!
      const active = u.plan_expires_at && new Date(u.plan_expires_at) > new Date()
      const base = active ? new Date(u.plan_expires_at) : new Date()
      await d.q(`UPDATE users SET plan_id=$2, plan_expires_at=$3, credits=$4 WHERE id=$1`, [p.user_id, plan.id, new Date(base.getTime() + days * 864e5), (active ? u.credits : 0) + credits])
    }
    await notify(p.user_id, 'Payment confirmed', `Reference ${p.reference}.`, p.release_id, d)
    return p
  })
}

export async function reservePayment(d: Db, input: { userId: string; purpose: 'release' | 'plan' | 'kc' | 'membership'; releaseId: string | null; planId: string | null; priceKobo: number; discountCode: string; currency?: string; kcQty?: number; period?: string }) {
  let discount: any = null
  if (input.discountCode) {
    if (!/^KALLY-[0-9]{6}$/.test(input.discountCode)) throw bad('That discount code is invalid or unavailable.', { discountCode: 'invalid' })
    discount = await d.q1(`SELECT id, percent_off, reserved_payment_id FROM discount_codes
      WHERE code=$1 AND redeemed_at IS NULL AND disabled_at IS NULL FOR UPDATE`, [input.discountCode])
    if (!discount || discount.reserved_payment_id) throw conflict('That discount code is invalid, already in use, or has been redeemed.', 'discount_unavailable')
  }
  const discountKobo = discount ? Math.floor(input.priceKobo * Number(discount.percent_off) / 100) : 0
  const amountKobo = input.priceKobo - discountKobo
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw bad('This discount cannot be applied to the selected plan.', { discountCode: 'invalid' })
  const reference = `KW-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`
  const payment = await d.q1(`INSERT INTO payments (user_id, reference, purpose, release_id, plan_id, amount_kobo, original_amount_kobo, discount_kobo, discount_code_id, checkout_reserving, currency, kc_qty, membership_period)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10,$11,$12) RETURNING id, reference, discount_code_id`, [input.userId, reference, input.purpose, input.releaseId, input.planId, amountKobo, input.priceKobo, discountKobo, discount?.id ?? null, input.currency ?? 'NGN', input.kcQty ?? null, input.period ?? null])
  if (discount) await d.q(`UPDATE discount_codes SET reserved_payment_id=$2 WHERE id=$1 AND reserved_payment_id IS NULL AND redeemed_payment_id IS NULL`, [discount.id, payment!.id])
  return { payment: payment!, amountKobo, originalAmountKobo: input.priceKobo, discountKobo }
}

export async function failReservedPayment(reference: string) {
  await tx(async (d) => {
    const payment = await d.q1(`UPDATE payments SET status='failed', checkout_reserving=false WHERE reference=$1 AND status='pending' RETURNING id, discount_code_id`, [reference])
    if (payment?.discount_code_id) await d.q(`UPDATE discount_codes SET reserved_payment_id=NULL WHERE id=$1 AND reserved_payment_id=$2 AND redeemed_payment_id IS NULL`, [payment.discount_code_id, payment.id])
  })
}

export const routes: Route[] = [
  ['POST', '/api/checkout', BUYERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, body, url, ip }) => {
    const u = user!
    await limit(`co:${u.id}`, 20, 3600)
    if ((await setting<string>('billing_mode', 'kc')) === 'kc') throw conflict('Releases are paid with KC. Buy KC, then submit your release.', 'use_kc')
    const discountCode = str(body.discountCode, 12).trim().toUpperCase()
    let plan: any, release: any = null, reservation: any
    if (body.releaseId) {
      release = await loadRelease(u, String(body.releaseId), { write: true })
      reservation = await tx(async (d) => {
        const locked = await d.q1(`SELECT id, status, paid_via FROM releases WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [release.id, u.id])
        if (!locked) throw notFound('Release not found.')
        if (!isEditable(locked.status)) throw conflict("This release can't be paid for now.", 'invalid_status')
        if (locked.paid_via) throw conflict('This release is already paid for. Submit it from the release page.', 'already_paid')
        const view = (await releaseView(release.id, d))!
        const currentPlan = (await validateRelease(d, view))!
        const pending = await d.q1(`SELECT p.reference, p.amount_kobo, p.original_amount_kobo, p.discount_kobo, p.checkout_url, p.checkout_reserving, p.created_at, d.code AS discount_code
          FROM payments p LEFT JOIN discount_codes d ON d.id=p.discount_code_id
          WHERE p.release_id=$1 AND p.purpose='release' AND p.status='pending' ORDER BY p.created_at DESC LIMIT 1`, [release.id])
        if (pending?.checkout_url) {
          if (discountCode && discountCode !== pending.discount_code) throw conflict('A different checkout is already open for this release. Complete or verify it before changing the discount code.', 'payment_pending')
          return { plan: currentPlan, payment: { reference: pending.reference }, amountKobo: Number(pending.amount_kobo), originalAmountKobo: Number(pending.original_amount_kobo), discountKobo: Number(pending.discount_kobo), authorizationUrl: pending.checkout_url, reserved: false }
        }
        if (pending?.checkout_reserving && Date.now() - new Date(pending.created_at).getTime() < 120_000) throw conflict('Checkout is already starting. Try again shortly.', 'checkout_in_progress')
        if (pending && !pending.checkout_reserving) throw conflict('A payment for this release is already pending. Complete or verify that checkout before starting another.', 'payment_pending')
        if (pending) {
          const failed = await d.q1(`UPDATE payments SET status='failed', checkout_reserving=false WHERE reference=$1 AND status='pending' RETURNING id, discount_code_id`, [pending.reference])
          if (failed?.discount_code_id) await d.q(`UPDATE discount_codes SET reserved_payment_id=NULL WHERE id=$1 AND reserved_payment_id=$2 AND redeemed_payment_id IS NULL`, [failed.discount_code_id, failed.id])
        }
        const created = await reservePayment(d, { userId: u.id, purpose: 'release', releaseId: release.id, planId: currentPlan.id, priceKobo: Number(currentPlan.price_kobo), discountCode })
        return { plan: currentPlan, ...created, authorizationUrl: null, reserved: true }
      })
      plan = reservation.plan
      if (!reservation.reserved) return { authorizationUrl: reservation.authorizationUrl!, reference: reservation.payment.reference, amount_kobo: reservation.amountKobo, original_amount_kobo: reservation.originalAmountKobo, discount_kobo: reservation.discountKobo }
    } else if (body.planId) {
      if (typeof body.planId !== 'string' || !UUID_RE.test(body.planId)) throw notFound('Plan not available.')
      plan = await q1(`SELECT * FROM plans WHERE id=$1 AND active`, [body.planId])
      if (!plan || !plan.entitlements?.membership_days) throw notFound('Plan not available.')
      reservation = await tx((d) => reservePayment(d, { userId: u.id, purpose: 'plan', releaseId: null, planId: plan.id, priceKobo: Number(plan.price_kobo), discountCode }))
    } else throw bad('Choose a release or a plan.', { releaseId: 'required' })

    const reference = reservation.payment.reference
    const amountKobo = reservation.amountKobo
    const base = (env('APP_URL') ?? url.origin).replace(/\/$/, '')
    let init
    try {
      init = await ps.initialize({ email: u.email, amountKobo, reference, callbackUrl: `${base}/app/payment/return?reference=${reference}`, metadata: { user_id: u.id, plan_id: plan.id, release_id: release?.id ?? null, discount_code_id: reservation.payment.discount_code_id ?? null } })
    } catch (error) {
      await failReservedPayment(reference)
      throw error
    }
    if (!init.ok || !init.data?.authorization_url) {
      await failReservedPayment(reference)
      throw new HttpError(502, 'upstream', 'Could not start the payment. Try again.')
    }
    await q(`UPDATE payments SET checkout_url=$2, checkout_reserving=false WHERE reference=$1 AND status='pending'`, [reference, init.data.authorization_url])
    await audit(u.id, 'payment.init', reference, { plan: plan.id, discount_kobo: reservation.discountKobo }, ip)
    return { authorizationUrl: init.data.authorization_url, reference, amount_kobo: amountKobo, original_amount_kobo: reservation.originalAmountKobo, discount_kobo: reservation.discountKobo }
  }],

  // Return trip from Paystack. Never trusts the browser: asks Paystack and compares amount and currency.
  ['GET', '/api/billing/verify', 'user', async ({ user, query }) => {
    const ref = str(query.get('reference') ?? '', 60)
    let p = await q1(`SELECT * FROM payments WHERE reference=$1 AND user_id=$2`, [ref, user!.id])
    if (!p) throw notFound('Payment reference not found.')
    if (p.status === 'pending') {
      const v = await ps.verify(ref)
      if (v.ok && v.data?.status === 'success' && v.data.currency === p.currency && Number(v.data.amount) === Number(p.amount_kobo)) await applyPayment(ref, Number(p.amount_kobo), v.data.id)
      else if (v.ok && ['failed', 'reversed'].includes(v.data?.status)) await failReservedPayment(ref) // abandoned stays pending
      p = (await q1(`SELECT * FROM payments WHERE reference=$1`, [ref]))!
    }
    return { status: p.status, amount_kobo: p.amount_kobo, reference: p.reference, release_id: p.release_id, purpose: p.purpose }
  }],

  ['POST', '/api/billing/webhook', 'webhook', async ({ raw, req }) => {
    if (!ps.validWebhook(raw, req.headers.get('x-paystack-signature'))) return json({ error: { code: 'bad_signature', message: 'Invalid signature.' } }, 401)
    let evt: any; try { evt = JSON.parse(raw) } catch { return json({ ok: true }) }
    if (evt?.event === 'charge.success' && typeof evt.data?.reference === 'string') {
      const pay = await q1(`SELECT currency FROM payments WHERE reference=$1`, [evt.data.reference])
      if (!pay || pay.currency !== evt.data.currency) return json({ ok: true })
      const done = await applyPayment(evt.data.reference, Number(evt.data.amount), evt.data.id)
      if (!done) {
        const p = await q1(`SELECT amount_kobo, status FROM payments WHERE reference=$1`, [evt.data.reference])
        if (p && p.status !== 'success' && Number(p.amount_kobo) !== Number(evt.data.amount)) await audit(null, 'payment.amount_mismatch', evt.data.reference, { expected: p.amount_kobo, got: evt.data.amount })
      }
    }
    return json({ ok: true })
  }],

  ['GET', '/api/billing', 'user', async ({ user }) => {
    const v = await userView(user!)
    const plan = v.plan ? await q1(`SELECT entitlements FROM plans WHERE id=$1`, [user!.plan_id]) : null
    return { plan: v.plan, credits: v.credits, entitlements: plan?.entitlements ?? {} }
  }],

  ['GET', '/api/invoices', 'user', async ({ user }) => ({
    items: (await q(`SELECT id, reference, amount_kobo, status, created_at FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`, [user!.id])),
  })],

  ['POST', '/api/billing/use-credit', BUYERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, body, ip }) => {
    const u = user!
    if ((await setting<string>('billing_mode', 'kc')) === 'kc') throw conflict('Releases are paid with KC.', 'use_kc')
    const r = await loadRelease(u, String(body.releaseId ?? ''), { write: true })
    if (!isEditable(r.status) || r.paid_via) throw conflict("This release can't use a credit.", 'invalid_status')
    await tx(async (d) => {
      const locked = await d.q1(`SELECT status, paid_via FROM releases WHERE id=$1 FOR UPDATE`, [r.id]) // serialises concurrent clicks
      if (!locked || !isEditable(locked.status) || locked.paid_via) throw conflict("This release can't use a credit.", 'invalid_status')
      const rel = (await releaseView(r.id, d))!
      await validateRelease(d, rel, { needPlan: false })
      const spent = await d.q1(`UPDATE users SET credits = credits - 1 WHERE id=$1 AND credits >= 1 AND plan_expires_at > now() RETURNING credits`, [u.id])
      if (!spent) throw new HttpError(402, 'no_credits', 'There are no release credits available on your membership.')
      if (!(await submitRelease(d, r.id, u.id, 'credit', null))) throw conflict("This release can't use a credit.", 'invalid_status') // rolls the credit back
      await audit(u.id, 'membership.credit_used', r.id, {}, ip, d)
    })
    const fresh = await q1(`SELECT credits FROM users WHERE id=$1`, [u.id])
    return { release: await releaseView(r.id), credits: fresh!.credits }
  }],
]
void isStaff; void mustUuid; void planFor

void membershipQuote
