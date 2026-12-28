// Store purchases arrive as RevenueCat webhook events (app_user_id = Kally user id). Credits go through the same KC ledger as Paystack.
import { timingSafeEqual } from 'node:crypto'
import { tx, type Db } from './db'
import { env, UUID_RE } from './http'
import { grantKc, activeMembership } from './kc'
import { setting, notify, audit } from './util'

export const validWebhookAuth = (header: string | null) => {
  const secret = env('REVENUECAT_WEBHOOK_SECRET'); if (!secret || !header) return false
  const a = Buffer.from(header), b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

type Evt = { id?: string; type?: string; app_user_id?: string; product_id?: string; transaction_id?: string; original_transaction_id?: string; expiration_at_ms?: number | null; store?: string; environment?: string; price?: number | null; currency?: string | null }

export async function applyStoreEvent(evt: Evt) {
  if (!evt.id || !evt.type) return 'ignored' as const
  return tx(async (d: Db) => {
    const uid = evt.app_user_id && UUID_RE.test(evt.app_user_id) ? evt.app_user_id : null
    const user = uid ? await d.q1(`SELECT id, role FROM users WHERE id=$1 FOR UPDATE`, [uid]) : null
    const log = (outcome: 'applied' | 'ignored' | 'needs_review', note = '') =>
      d.q1(`INSERT INTO iap_events (event_id, user_id, type, product_id, store, environment, transaction_id, price, currency, outcome, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [evt.id, user?.id ?? null, evt.type, evt.product_id ?? null, evt.store ?? null, evt.environment ?? null, evt.transaction_id ?? null, evt.price ?? null, evt.currency ?? null, outcome, note])
    if (await d.q1(`SELECT 1 FROM iap_events WHERE event_id=$1`, [evt.id])) return 'ignored' as const   // retry
    // Sandbox purchases only count in non-production, so test accounts never mint real KC.
    if (evt.environment === 'SANDBOX' && env('IAP_ALLOW_SANDBOX') !== '1') { await log('ignored', 'sandbox'); return 'ignored' as const }
    if (evt.type === 'TEST') { await log('ignored', 'test'); return 'ignored' as const }
    if (!user) { await log('needs_review', 'unknown app_user_id'); return 'needs_review' as const }
    if (evt.store !== 'APP_STORE' && evt.store !== 'PLAY_STORE') { await log('ignored', `store ${evt.store}`); return 'ignored' as const }
    const prod = evt.product_id ? await d.q1(`SELECT * FROM iap_products WHERE product_id=$1`, [evt.product_id]) : null
    if (!prod || !prod.active) { await log('needs_review', 'unmapped product'); return 'needs_review' as const }
    const txn = evt.transaction_id ?? evt.id, source = evt.store === 'APP_STORE' ? 'apple' : 'google'

    if (evt.type === 'CANCELLATION') {       // store refund or cancellation: KC may already be spent, so a human decides
      await log('needs_review', `cancellation/refund for ${txn}`); await audit(null, 'iap.cancellation', txn, { user_id: user.id, product: evt.product_id }, null, d); return 'needs_review' as const
    }
    if (evt.type === 'NON_RENEWING_PURCHASE' && prod.kind === 'kc_pack') {
      await grantKc(d, { userId: user.id, qty: Number(prod.kc_qty), source: 'purchase', reason: 'purchase', idemKey: `iap:${txn}:kc`, memo: `Purchased ${prod.kc_qty} KC (${source})` })
      await notify(user.id, 'KC added', `${prod.kc_qty} KC added to your wallet.`, null, d); await log('applied'); return 'applied' as const
    }
    if ((evt.type === 'INITIAL_PURCHASE' || evt.type === 'RENEWAL') && prod.kind === 'membership') {
      if (!evt.expiration_at_ms) { await log('needs_review', 'subscription without expiry'); return 'needs_review' as const }
      const end = new Date(evt.expiration_at_ms), now = new Date()
      if (end <= now) { await log('ignored', 'already expired'); return 'ignored' as const }
      const ins = await d.q1(`INSERT INTO memberships (user_id, period, starts_at, expires_at, source, store_txn_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [user.id, prod.period, now, end, source, txn])
      if (ins) {
        const grant = user.role === 'label' ? 0 : Number(await setting<number>(prod.period === 'annual' ? 'kc_grant_annual' : 'kc_grant_monthly', prod.period === 'annual' ? 10 : 1, d))
        if (grant > 0) {
          const days = Number(await setting<number>('kc_monthly_expiry_days', 90, d))
          await grantKc(d, { userId: user.id, qty: grant, source: 'membership', reason: 'membership_grant', expiresAt: prod.period === 'annual' ? end : new Date(Date.now() + days * 864e5), idemKey: `iap:${txn}:membership`, memo: `${prod.period} membership (${source})` })
        }
        await notify(user.id, 'Membership active', `Active until ${end.toISOString().slice(0, 10)}.`, null, d)
      }
      await log('applied'); return 'applied' as const
    }
    if (evt.type === 'EXPIRATION') {         // access follows the store: end store-sourced memberships now
      await d.q(`UPDATE memberships SET expires_at=LEAST(expires_at, now()) WHERE user_id=$1 AND source IN ('apple','google') AND expires_at > now()`, [user.id])
      await log('applied', 'expired'); return 'applied' as const
    }
    await log('ignored', evt.type); return 'ignored' as const
  })
}
