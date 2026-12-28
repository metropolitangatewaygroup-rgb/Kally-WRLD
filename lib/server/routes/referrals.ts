import { randomInt } from 'node:crypto'
import { q, q1, tx } from '../db'
import { bad, conflict, env, forbidden, mustUuid } from '../http'
import { audit } from '../util'
import type { Route } from '../router'

const ADMIN: ('admin')[] = ['admin']
const referralRoles = new Set(['artist', 'label', 'staff'])

function referralCode(role: string) {
  const prefix = role === 'artist' ? 'A' : role === 'label' ? 'L' : 'S'
  return `KALLY-${prefix}-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`
}

async function ensureReferralCode(userId: string, role: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = referralCode(role)
    try {
      const row = await q1(`INSERT INTO referral_codes (owner_id, code) VALUES ($1,$2)
        ON CONFLICT (owner_id) DO UPDATE SET owner_id=EXCLUDED.owner_id
        RETURNING id, code, created_at`, [userId, code])
      if (row) return row
    } catch (error: any) {
      if (error?.code !== '23505') throw error
    }
  }
  throw conflict('A referral link could not be created. Try again.', 'code_unavailable')
}

export const routes: Route[] = [
  ['GET', '/api/referrals/me', 'user', async ({ user, url }) => {
    if (!referralRoles.has(user!.role)) throw forbidden('Referral links are available to artists, labels, and staff.')
    const code = await ensureReferralCode(user!.id, user!.role)
    const stats = await q1(`SELECT count(*)::int AS signups,
      count(*) FILTER (WHERE verified_at IS NOT NULL)::int AS verified,
      count(*) FILTER (WHERE converted_at IS NOT NULL)::int AS converted
      FROM referral_attributions WHERE referrer_id=$1`, [user!.id])
    const base = env('APP_URL')?.replace(/\/$/, '') || url.origin
    const link = new URL('/register', base)
    link.searchParams.set('ref', code.code)
    return { code: code.code, link: link.toString(), created_at: code.created_at, stats: { signups: stats?.signups ?? 0, verified: stats?.verified ?? 0, converted: stats?.converted ?? 0 } }
  }],

  ['GET', '/api/admin/discount-codes', ADMIN, async () => ({ items: await q(`SELECT d.id, d.code, d.percent_off, d.created_at, d.redeemed_at, d.disabled_at,
      CASE WHEN d.redeemed_at IS NOT NULL THEN 'redeemed' WHEN d.disabled_at IS NOT NULL THEN 'disabled'
        WHEN d.reserved_payment_id IS NOT NULL THEN 'reserved' ELSE 'available' END AS status,
      creator.username AS created_by
      FROM discount_codes d JOIN users creator ON creator.id=d.created_by
      ORDER BY d.created_at DESC LIMIT 200`) })],

  ['POST', '/api/admin/discount-codes', ADMIN, async ({ user, body, ip }) => {
    const percent = body.percent_off
    if (!Number.isInteger(percent) || percent < 1 || percent > 90) throw bad('Choose a discount from 1% to 90%.', { percent_off: 'invalid' })
    let created: any = null
    for (let attempt = 0; attempt < 12 && !created; attempt++) {
      try {
        created = await q1(`INSERT INTO discount_codes (code, percent_off, created_by) VALUES ($1,$2,$3)
          ON CONFLICT (code) DO NOTHING RETURNING id, code, percent_off, created_at`, [`KALLY-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`, percent, user!.id])
      } catch (error: any) {
        if (error?.code !== '23505') throw error
      }
    }
    if (!created) throw conflict('A unique code could not be generated. Try again.', 'code_unavailable')
    await audit(user!.id, 'discount_code.created', created.id, { percent_off: percent }, ip)
    return { discount: { ...created, redeemed_at: null, disabled_at: null, status: 'available' } }
  }],

  ['POST', '/api/admin/discount-codes/:id/disable', ADMIN, async ({ user, params, ip }) => {
    const id = mustUuid(params.id)
    const disabled = await q1(`UPDATE discount_codes SET disabled_at=now() WHERE id=$1 AND redeemed_at IS NULL AND reserved_payment_id IS NULL RETURNING id, code`, [id])
    if (!disabled) throw conflict('Only unused, unreserved codes can be disabled.', 'invalid_status')
    await audit(user!.id, 'discount_code.disabled', disabled.id, {}, ip)
    return { ok: true }
  }],
]
