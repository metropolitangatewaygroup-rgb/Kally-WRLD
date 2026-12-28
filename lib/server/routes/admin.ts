// Admin oversight: overview, users, plans, stores, FX, settings, audit, ledger corrections.
import { createHash, randomBytes } from 'node:crypto'
import { q, q1, tx } from '../db'
import { hashPassword } from '../auth-security'
import { issueCode } from './auth'
import { HttpError, bad, notFound, conflict, str, mustUuid, isObj } from '../http'
import { audit, balanceOf, setting } from '../util'
import { userView, usersView, releaseSelect, releaseViews, ledgerView } from '../views'
import type { Route } from '../router'

const A = ['admin'] as 'admin'[]
const planView = (p: any) => ({ id: p.id, name: p.name, price_kobo: p.price_kobo, entitlements: p.entitlements ?? {}, popular: p.popular, active: p.active })
export const FX_MIN = 50_000, FX_MAX = 500_000 // ₦500 to ₦5,000 per USD, in kobo
const SETTING_RULES: Record<string, (v: unknown) => unknown> = {
  lead_time_days: (v) => { if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 90) throw bad('Lead time must be 0 to 90 days.', { lead_time_days: 'range' }); return v },
  max_audio_mb: (v) => { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 1000) throw bad('Max audio size must be 1 to 1000 MB.', { max_audio_mb: 'range' }); return v },
  min_payout_cents: (v) => { if (!Number.isInteger(v) || (v as number) < 100 || (v as number) > 10_000_000) throw bad('Minimum payout must be at least $1.00.', { min_payout_cents: 'range' }); return v },
  maintenance: (v) => { if (typeof v !== 'boolean') throw bad('Choose whether maintenance mode is on or off.', { maintenance: 'invalid' }); return v },
  beta_invite_limit: (v) => { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 500) throw bad('Invite limit must be between 1 and 500.', { beta_invite_limit: 'range' }); return v },
}

export const routes: Route[] = [
  ['GET', '/api/admin/beta-invites', A, async () => {
    const [r, inviteLimit] = await Promise.all([
      q1(`SELECT count(*)::int AS issued, count(*) FILTER (WHERE redeemed_at IS NOT NULL)::int AS redeemed, count(*) FILTER (WHERE redeemed_at IS NULL AND expires_at>now())::int AS available FROM beta_invites`),
      setting<number>('beta_invite_limit', 10),
    ])
    return { issued: r!.issued, redeemed: r!.redeemed, available: r!.available, limit: inviteLimit }
  }],
  ['POST', '/api/admin/beta-invites', A, async ({ user, body, ip }) => {
    const inviteLimit = await setting<number>('beta_invite_limit', 10)
    const count = body.count === undefined ? 1 : body.count
    if (!Number.isInteger(count) || count < 1 || count > inviteLimit) throw bad(`Choose between 1 and ${inviteLimit} invite codes.`, { count: 'range' })
    const created = await tx(async (d) => {
      await d.q(`SELECT pg_advisory_xact_lock(hashtext('kally-beta-invite-limit'))`)
      const total = await d.q1(`SELECT count(*)::int AS n FROM beta_invites`)
      const remaining = inviteLimit - Number(total?.n ?? 0)
      if (remaining <= 0) throw conflict('All available invite codes have been created. Increase the limit in Rates & settings if you need more.', 'invite_limit_reached')
      if (count > remaining) throw conflict(`You can create ${remaining} more invite code${remaining === 1 ? '' : 's'}.`, 'invite_limit_reached')
      const codes = Array.from({ length: count }, () => `KALLY-${randomBytes(9).toString('hex').toUpperCase()}`)
      for (const code of codes) {
        const codeHash = createHash('sha256').update(code).digest('hex')
        await d.q(`INSERT INTO beta_invites (code_hash, created_by) VALUES ($1,$2)`, [codeHash, user!.id])
      }
      return codes
    })
    await audit(user!.id, 'beta.invites_issued', 'closed_beta', { count: created.length }, ip)
    return { codes: created, message: 'Save these codes now. They are shown only once.' }
  }],
  ['GET', '/api/admin/overview', A, async () => {
    const r = await q1(`SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM releases) AS releases,
      (SELECT count(*)::int FROM releases WHERE status='in_review') AS in_review,
      (SELECT count(*)::int FROM payouts WHERE status='pending') AS pending_payouts,
      (SELECT COALESCE(SUM(amount_cents),0)::bigint FROM ledger) AS ledger_cents,
      (SELECT count(DISTINCT release_id)::int FROM release_stores WHERE status='failed') + (SELECT count(*)::int FROM releases WHERE status='needs_changes') AS failures`)
    return { ...r, ledger_cents: Number(r!.ledger_cents) }
  }],

  ['POST', '/api/admin/users', A, async ({ user, body, ip }) => {
    const email = str(body.email, 255).trim().toLowerCase()
    const username = str(body.username, 20).trim().toLowerCase().replace(/^@/, '')
    const role = body.role ?? 'artist'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address.', { email: 'invalid' })
    if (!/^[a-z][a-z0-9_]{1,18}[a-z0-9]$/.test(username) || username.includes('__')) throw bad('Username must be 3–20 characters, starting with a letter and using letters, numbers, or single underscores.', { username: 'invalid' })
    if (!['artist', 'label', 'staff', 'admin'].includes(role)) throw bad('Choose a valid account role.', { role: 'invalid' })
    if (await q1(`SELECT 1 FROM users WHERE lower(email)=$1 OR lower(username)=$2`, [email, username])) throw conflict('That email or username is already in use.', 'account_taken')
    const generatedPassword = randomBytes(32).toString('base64url')
    const passwordHash = await hashPassword(generatedPassword)
    let created: any
    try {
      created = await q1(`INSERT INTO users (username,email,password_hash,role,onboarded,email_verified_at,session_version) VALUES ($1,$2,$3,$4,$5,now(),0) RETURNING *`, [username, email, passwordHash, role, role === 'staff' || role === 'admin'])
    } catch (e: any) { if (e?.code === '23505') throw conflict('That email or username is already in use.', 'account_taken'); throw e }
    if (!created) throw new HttpError(500, 'internal', 'Could not create user.')
    try { await issueCode(created.id, email, 'password_reset') }
    catch (error) { await q(`DELETE FROM users WHERE id=$1`, [created.id]); throw error }
    await audit(user!.id, 'user.created_by_admin', created.id, { role }, ip)
    return { user: await userView(created), message: 'Account created. A password setup email has been sent.' }
  }],
  ['GET', '/api/admin/users', A, async ({ query }) => {
    const s = str(query.get('q'), 60).toLowerCase()
    const rows = await q(`SELECT * FROM users WHERE ($1='' OR lower(username) LIKE $2 OR lower(email) LIKE $2) ORDER BY created_at DESC LIMIT 500`, [s, `%${s.replace(/[%_\\]/g, '')}%`])
    return { items: await usersView(rows) }
  }],
  ['GET', '/api/admin/users/:id', A, async ({ params }) => {
    const u = await q1(`SELECT * FROM users WHERE id=$1`, [mustUuid(params.id)]); if (!u) throw notFound('User not found.')
    const rels = await q(releaseSelect(`r.owner_id=$1 ORDER BY r.created_at DESC LIMIT 200`), [u.id])
    const led = await q(`SELECT * FROM ledger WHERE user_id=$1 ORDER BY created_at DESC, id DESC LIMIT 200`, [u.id])
    return { user: await userView(u), releases: await releaseViews(rels), ledger: led.map(ledgerView), balance_cents: await balanceOf(u.id) }
  }],
  ['PATCH', '/api/admin/users/:id', A, async ({ user, params, body, ip }) => {
    const id = mustUuid(params.id)
    const sets: string[] = [], vals: unknown[] = [id]
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`) }
    if (body.role !== undefined) { if (!['artist', 'label', 'staff', 'admin'].includes(body.role)) throw bad('Invalid role.', { role: 'invalid' }); add('role', body.role) }
    if (body.status !== undefined) { if (!['active', 'suspended'].includes(body.status)) throw bad('Invalid status.', { status: 'invalid' }); add('status', body.status) }
    if (body.credits !== undefined) { if (!Number.isInteger(body.credits) || body.credits < 0 || body.credits > 1000) throw bad('Credits must be 0 to 1000.', { credits: 'range' }); add('credits', body.credits) }
    if (!sets.length) throw bad('Nothing to update.')
    // An admin cannot demote or suspend themselves: that is how you lock everyone out.
    if (id === user!.id && ((body.role !== undefined && body.role !== 'admin') || body.status === 'suspended')) throw conflict("You can't change your own role or suspend yourself.", 'self_lockout')
    const u = await tx(async (d) => {
      if (body.role !== undefined && body.role !== 'admin' || body.status === 'suspended') {
        const t = await d.q1(`SELECT role, status FROM users WHERE id=$1 FOR UPDATE`, [id])
        if (t?.role === 'admin' && t.status === 'active') {
          const others = await d.q1(`SELECT count(*)::int AS n FROM users WHERE role='admin' AND status='active' AND id<>$1`, [id])
          if (others!.n < 1) throw conflict('That would remove the last active admin.', 'last_admin')
        }
      }
      return d.q1(`UPDATE users SET ${sets.join(', ')} WHERE id=$1 RETURNING *`, vals)
    })
    if (!u) throw notFound('User not found.')
    await audit(user!.id, 'user.update', id, { role: body.role, status: body.status, credits: body.credits }, ip)
    return { user: await userView(u) }
  }],

  ['GET', '/api/admin/pricing-analytics', A, async () => {
    const [totals, monthly, plans] = await Promise.all([
      q1(`SELECT
        COALESCE(SUM(amount_kobo),0)::text AS collected_kobo,
        count(*) FILTER (WHERE status='success')::int AS successful_payments,
        count(DISTINCT user_id) FILTER (WHERE status='success')::int AS unique_payers,
        COALESCE(SUM(amount_kobo) FILTER (WHERE status='success' AND paid_at >= now() - interval '30 days'),0)::text AS last_30_days_kobo,
        COALESCE(SUM(amount_kobo) FILTER (WHERE status='success' AND paid_at >= now() - interval '60 days' AND paid_at < now() - interval '30 days'),0)::text AS previous_30_days_kobo
        FROM payments WHERE status='success'`),
      q(`WITH months AS (
        SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS month_start
      ) SELECT to_char(months.month_start, 'YYYY-MM') AS month,
        COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.purpose='release'),0)::text AS release_kobo,
        COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.purpose='plan'),0)::text AS membership_kobo,
        count(p.id)::int AS payments
        FROM months LEFT JOIN payments p ON p.status='success' AND p.paid_at >= months.month_start AND p.paid_at < months.month_start + interval '1 month'
        GROUP BY months.month_start ORDER BY months.month_start`),
      q(`SELECT pl.id, pl.name, pl.active, pl.price_kobo::text AS current_price_kobo,
        count(p.id)::int AS successful_payments,
        COALESCE(SUM(p.amount_kobo),0)::text AS collected_kobo,
        COALESCE(SUM(p.discount_kobo),0)::text AS discounts_kobo
        FROM plans pl LEFT JOIN payments p ON p.plan_id=pl.id AND p.status='success'
        GROUP BY pl.id ORDER BY pl.sort, pl.created_at`),
    ])
    return {
      totals: {
        collected_kobo: String(totals?.collected_kobo ?? '0'),
        successful_payments: Number(totals?.successful_payments ?? 0),
        unique_payers: Number(totals?.unique_payers ?? 0),
        last_30_days_kobo: String(totals?.last_30_days_kobo ?? '0'),
        previous_30_days_kobo: String(totals?.previous_30_days_kobo ?? '0'),
      },
      monthly: monthly.map((row) => ({ ...row, release_kobo: String(row.release_kobo), membership_kobo: String(row.membership_kobo) })),
      plans: plans.map((row) => ({ ...row, current_price_kobo: String(row.current_price_kobo), collected_kobo: String(row.collected_kobo), discounts_kobo: String(row.discounts_kobo) })),
      data_through: new Date().toISOString(),
    }
  }],
  ['GET', '/api/admin/plans', A, async () => ({ items: (await q(`SELECT * FROM plans ORDER BY sort, created_at`)).map(planView) })],
  ['PUT', '/api/admin/plans', A, async ({ user, body, ip }) => {
    const p = await q1(`SELECT * FROM plans WHERE id=$1`, [mustUuid(body.id)]); if (!p) throw notFound('Plan not found.')
    const name = body.name === undefined ? p.name : str(body.name, 60).trim()
    const price = body.price_kobo === undefined ? Number(p.price_kobo) : body.price_kobo
    if (!name) throw bad('Plan name is required.', { name: 'required' })
    if (!Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000) throw bad('Price must be a whole number of kobo.', { price_kobo: 'invalid' })
    if (body.entitlements !== undefined && !isObj(body.entitlements)) throw bad('entitlements must be an object.', { entitlements: 'invalid' })
    if (body.popular !== undefined && typeof body.popular !== 'boolean') throw bad('Featured status must be true or false.', { popular: 'invalid' })
    if (body.active !== undefined && typeof body.active !== 'boolean') throw bad('Availability must be true or false.', { active: 'invalid' })
    try {
      await q(`UPDATE plans SET name=$2, price_kobo=$3, entitlements=$4, popular=$5, active=$6 WHERE id=$1`, [p.id, name, price, JSON.stringify(body.entitlements ?? p.entitlements), typeof body.popular === 'boolean' ? body.popular : p.popular, typeof body.active === 'boolean' ? body.active : p.active])
    } catch (e: any) { if (e?.code === '23505') throw conflict('A plan with that name already exists.', 'duplicate'); throw e }
    await audit(user!.id, 'plan.update', p.id, { name, price_kobo: price }, ip)
    return { items: (await q(`SELECT * FROM plans ORDER BY sort, created_at`)).map(planView) }
  }],
  ['GET', '/api/admin/stores', A, async () => ({ items: await q(`SELECT id, name, active FROM stores ORDER BY name`) })],
  ['PUT', '/api/admin/stores', A, async ({ user, body, ip }) => {
    const name = str(body.name, 60)
    try {
      if (body.id) {
        const s = await q1(`SELECT * FROM stores WHERE id=$1`, [mustUuid(body.id)]); if (!s) throw notFound('Store not found.')
        await q(`UPDATE stores SET name=$2, active=$3 WHERE id=$1`, [s.id, name || s.name, typeof body.active === 'boolean' ? body.active : s.active])
        await audit(user!.id, 'store.update', s.id, { name: name || s.name, active: body.active }, ip)
      } else {
        if (!name) throw bad('Store name is required.', { name: 'required' })
        const s = await q1(`INSERT INTO stores (name, active) VALUES ($1,$2) RETURNING id`, [name, body.active !== false])
        await audit(user!.id, 'store.create', s!.id, { name }, ip)
      }
    } catch (e: any) { if (e?.code === '23505') throw conflict('A store with that name already exists.', 'duplicate'); throw e }
    return { items: await q(`SELECT id, name, active FROM stores ORDER BY name`) }
  }],

  // FX: kobo per 1 USD. Bounds stop a typo (₦1,500 entered as 15) from mispricing every payout.
  ['PUT', '/api/admin/rates', A, async ({ user, body, ip }) => {
    const rate = body.rate
    if (!Number.isInteger(rate) || rate < FX_MIN || rate > FX_MAX) throw bad(`Rate is kobo per USD, between ${FX_MIN} (₦${FX_MIN / 100}) and ${FX_MAX} (₦${FX_MAX / 100}).`, { rate: 'range' })
    const prev = await q1(`SELECT usd_to_ngn_kobo AS rate FROM fx_rates ORDER BY effective_at DESC, id DESC LIMIT 1`)
    if (prev && Math.abs(rate - Number(prev.rate)) / Number(prev.rate) > 0.25 && body.confirm !== true) throw new HttpError(409, 'confirm_required', 'That is more than 25% away from the current rate. Send confirm: true if it is correct.')
    const fx = await q1(`INSERT INTO fx_rates (usd_to_ngn_kobo, created_by) VALUES ($1,$2) RETURNING usd_to_ngn_kobo AS rate, effective_at`, [rate, user!.id])
    await audit(user!.id, 'fx.update', String(rate), { previous: prev ? Number(prev.rate) : null }, ip)
    return { fx: { rate: Number(fx!.rate), effective_at: fx!.effective_at } }
  }],
  ['PUT', '/api/admin/settings', A, async ({ user, body, ip }) => {
    const keys = Object.keys(body).filter((k) => k in SETTING_RULES)
    if (!keys.length) throw bad('No known settings supplied.')
    for (const k of keys) { const v = SETTING_RULES[k](body[k]); await q(`INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]) }
    await audit(user!.id, 'settings.update', keys.join(','), Object.fromEntries(keys.map((k) => [k, body[k]])), ip)
    const all = await q(`SELECT key, value FROM settings WHERE key = ANY($1)`, [Object.keys(SETTING_RULES)])
    return { settings: Object.fromEntries(all.map((r) => [r.key, r.value])) }
  }],
  ['GET', '/api/admin/audit', A, async () => ({
    items: (await q(`SELECT a.id, a.action, a.target, a.meta, a.created_at, COALESCE(u.username,'system') AS actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 300`)),
  })],

  // Correction of a single ledger row: a negative twin. Payout holds are not reversible here (reject the payout instead).
  ['POST', '/api/admin/ledger/reverse', A, async ({ user, body, ip }) => {
    const id = mustUuid(body.id); const reason = str(body.reason, 300) || 'Admin correction'
    await tx(async (d) => {
      const e = await d.q1(`SELECT * FROM ledger WHERE id=$1 FOR SHARE`, [id]); if (!e) throw notFound('Ledger entry not found.')
      if (!['earning', 'adjustment'].includes(e.kind)) throw conflict("Only earnings and adjustments can be reversed here.", 'not_reversible')
      await d.q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ledger:${id}`])
      if (e.statement_id && (await d.q1(`SELECT 1 AS x FROM statements WHERE id=$1 AND status='reversed'`, [e.statement_id]))) throw conflict('That statement was already reversed.', 'already_reversed')
      if (await d.q1(`SELECT 1 AS x FROM ledger WHERE kind='reversal' AND memo = $1`, [`Reversal of ${id}`])) throw conflict('Already reversed.', 'already_reversed')
      await d.q(`INSERT INTO ledger (user_id, release_id, track_id, statement_id, kind, amount_cents, store, territory, period, memo) VALUES ($1,$2,$3,$4,'reversal',$5,$6,$7,$8,$9)`,
        [e.user_id, e.release_id, e.track_id, e.statement_id, -e.amount_cents, e.store, e.territory, e.period, `Reversal of ${id}`])
    })
    await audit(user!.id, 'ledger.reverse', id, { reason }, ip)
    return { ok: true }
  }],
]
