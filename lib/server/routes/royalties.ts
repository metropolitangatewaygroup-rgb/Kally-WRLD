// Ledger, balances, bank accounts, payouts, royalty statements.
import { createHash } from 'node:crypto'
import { q, q1, tx } from '../db'
import { HttpError, bad, notFound, conflict, str, mustUuid } from '../http'
import { limit, audit, notify, setting, latestFx, balanceOf, kobo, allocate } from '../util'
import { ledgerView, payoutView } from '../views'
import * as ps from '../paystack'
import { encryptField, decryptField, fingerprint } from '../crypto'
import type { Route } from '../router'

const csvEsc = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
let bankCache: { at: number; items: { code: string; name: string }[] } | null = null

type Row = { isrc: string; store: string; territory: string; period: string; units: number; amount_cents: number }
const STATEMENT_SOURCES: Record<string, string> = { spotify: 'Spotify', apple_music: 'Apple Music', youtube_music: 'YouTube Music', amazon_music: 'Amazon Music', tidal: 'TIDAL', deezer: 'Deezer', boomplay: 'Boomplay', audiomack: 'Audiomack', shazam: 'Shazam', once_app: 'ONCE', other: 'Other DSP' }
const statementSource = (value: unknown) => {
  const source = value === undefined ? 'other' : typeof value === 'string' ? value : ''
  if (!Object.hasOwn(STATEMENT_SOURCES, source)) throw bad('Choose a supported DSP source.', { source: 'invalid' })
  return { key: source, label: STATEMENT_SOURCES[source] }
}
// Server-side re-validation of statement rows. The browser's own match results are never trusted.
async function planStatement(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length) throw bad('The statement has no rows.')
  if (raw.length > 20_000) throw bad('Too many rows. Split the file (max 20,000 rows).')
  const rows = raw as Record<string, any>[]
  const isrcs = [...new Set(rows.map((r) => String(r?.isrc ?? '').trim().toUpperCase()).filter(Boolean))]
  const trk = await q(`SELECT t.id, t.isrc, t.release_id, t.title FROM tracks t JOIN releases r ON r.id=t.release_id WHERE t.isrc = ANY($1) AND r.status IN ('approved','distributing','live','takedown_requested','taken_down')`, [isrcs])
  const byIsrc = new Map(trk.map((t) => [t.isrc, t]))
  const spl = trk.length ? await q(`SELECT track_id, holder_user_id, bps, status FROM splits WHERE track_id = ANY($1) ORDER BY created_at, id`, [trk.map((t) => t.id)]) : []
  const unmatched: { row: number; isrc: string; error: string }[] = [], matched: Row[] = []
  const entries: { user_id: string; cents: number; release_id: string; track_id: string; store: string; territory: string; period: string; memo: string }[] = []
  rows.forEach((r, i) => {
    const line = i + 2, isrc = String(r?.isrc ?? '').trim().toUpperCase()
    const store = String(r?.store ?? '').trim(), territory = String(r?.territory ?? '').trim().toUpperCase(), period = String(r?.period ?? '')
    const units = Number(r?.units), cents = Number(r?.amount_cents)
    const fail = (error: string) => { unmatched.push({ row: line, isrc, error }) }
    if (!isrc) return fail('ISRC is required.')
    if (!store || store.length > 60) return fail('Store is required.')
    if (!territory || territory.length > 20) return fail('Territory is required.')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return fail('Period must use YYYY-MM.')
    if (!Number.isInteger(units) || units < 0) return fail('Units must be a non-negative integer.')
    if (!Number.isSafeInteger(cents) || cents === 0 || Math.abs(cents) > 100_000_000) return fail('Net amount must be non-zero USD cents within the import limit. Negative values are allowed for DSP corrections.')
    const t = byIsrc.get(isrc); if (!t) return fail('ISRC does not match an approved release.')
    const holders = spl.filter((s) => s.track_id === t.id)
    if (!holders.length || holders.reduce((a, s) => a + s.bps, 0) !== 10000) return fail('Track splits are incomplete.')
    if (holders.some((s) => s.status !== 'accepted' || !s.holder_user_id)) return fail('Splits are pending acceptance. Resolve them, then import again.')
    const sign = Math.sign(cents)
    const parts = allocate(Math.abs(cents), holders.map((s) => s.bps)).map((part) => part * sign)
    holders.forEach((s, k) => { if (parts[k] !== 0) entries.push({ user_id: s.holder_user_id, cents: parts[k], release_id: t.release_id, track_id: t.id, store, territory, period, memo: `${t.title} · ${isrc}` }) })
    matched.push({ isrc, store, territory, period, units, amount_cents: cents })
  })
  const periods = [...new Set(matched.map((m) => m.period))].sort()
  return { rows: rows.length, matched, unmatched, entries, period: periods.join(',').slice(0, 60) || 'n/a', total: matched.reduce((a, m) => a + m.amount_cents, 0) }
}

export const routes: Route[] = [
  ['GET', '/api/overview', 'user', async ({ user }) => {
    const u = user!
    const own = await q(`SELECT status, count(*)::int AS n FROM releases WHERE owner_id=$1 OR ($2='label' AND owner_id IN (SELECT artist_id FROM roster WHERE label_id=$1 AND status='accepted')) GROUP BY status`, [u.id, u.role])
    const n = (...s: string[]) => own.filter((r) => s.includes(r.status)).reduce((a, r) => a + r.n, 0)
    const recent = await q1(`SELECT COALESCE(SUM(amount_cents),0)::bigint AS v FROM ledger WHERE user_id=$1 AND kind='earning' AND created_at > now() - interval '30 days'`, [u.id])
    return { live: n('live'), in_review: n('in_review'), drafts: n('draft'), balance_cents: await balanceOf(u.id), recent_cents: Number(recent!.v), needs_attention: n('needs_changes', 'rejected') }
  }],

  ['GET', '/api/settings', 'user', async () => {
    const fx = await latestFx()
    const g = async (k: string, d: unknown) => setting(k, d as never)
    return { lead_time_days: Number(await g('lead_time_days', 7)), max_audio_mb: Number(await g('max_audio_mb', 200)), min_payout_cents: Number(await g('min_payout_cents', 500)), beta_invite_limit: Number(await g('beta_invite_limit', 10)), maintenance: (await g('maintenance', false)) === true, fx_rate: fx ? Number(fx.rate) : 0, fx_effective_at: (fx?.effective_at ?? new Date(0)).toISOString() }
  }],

  ['GET', '/api/royalties/summary', 'user', async ({ user }) => {
    const [balance, fx, entries] = await Promise.all([
      balanceOf(user!.id), latestFx(),
      q(`SELECT * FROM ledger WHERE user_id=$1 AND kind IN ('earning','reversal','adjustment') AND created_at > now() - interval '12 months' ORDER BY created_at DESC, id LIMIT 1000`, [user!.id]),
    ])
    const rate = fx ? Number(fx.rate) : 0
    return { balance_cents: balance, ngn_kobo: kobo(balance, rate), fx_rate: rate, fx_effective_at: (fx?.effective_at ?? new Date(0)).toISOString(), monthly: entries.map(ledgerView) }
  }],
  ['GET', '/api/royalties/ledger', 'user', async ({ user, query }) => {
    const cursor = query.get('cursor'); let before: string | null = null, bid = ''
    if (cursor) { const [t, i] = Buffer.from(cursor, 'base64url').toString().split('|'); before = t; bid = i }
    const rows = await q(`SELECT * FROM ledger WHERE user_id=$1 AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid)) ORDER BY created_at DESC, id DESC LIMIT 1001`, [user!.id, before, bid || '00000000-0000-0000-0000-000000000000'])
    const page = rows.slice(0, 1000), last = page[page.length - 1]
    return { items: page.map(ledgerView), ...(rows.length > 1000 ? { nextCursor: Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString('base64url') } : {}) }
  }],
  ['GET', '/api/royalties/export', 'user', async ({ user }) => {
    const rows = await q(`SELECT l.created_at, l.kind, l.amount_cents, l.store, l.territory, l.period, l.memo FROM ledger l WHERE l.user_id=$1 ORDER BY l.created_at DESC, l.id DESC LIMIT 50000`, [user!.id])
    const csv = ['date,kind,store,territory,period,memo,amount_usd', ...rows.map((r) => [r.created_at.toISOString(), r.kind, r.store, r.territory, r.period, r.memo, (r.amount_cents / 100).toFixed(2)].map(csvEsc).join(','))].join('\n')
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="kally-royalties.csv"', 'cache-control': 'no-store' } })
  }],

  // ── banks (Paystack) ──
  ['GET', '/api/banks', 'user', async () => {
    if (bankCache && Date.now() - bankCache.at < 3_600_000) return { items: bankCache.items }
    const r = await ps.listBanks(); if (!r.ok) throw new HttpError(502, 'upstream', "Couldn't load banks.")
    const items = (r.data as any[]).map((b) => ({ code: String(b.code), name: String(b.name) })).sort((a, b) => a.name.localeCompare(b.name))
    bankCache = { at: Date.now(), items }; return { items }
  }],
  ['POST', '/api/bank-accounts/resolve', 'user', async ({ user, body }) => {
    await limit(`bk:${user!.id}`, 30, 3600)
    const n = str(body.account_number, 10), c = str(body.bank_code, 10)
    if (!/^\d{10}$/.test(n) || !/^\d{3,6}$/.test(c)) throw bad('Enter a 10-digit account number and choose a bank.', { account_number: 'invalid' })
    const r = await ps.resolveAccount(n, c); if (!r.ok) throw bad("We couldn't verify that account.", { account_number: 'unverified' })
    return { account_name: String(r.data.account_name), demo: false }
  }],
  ['GET', '/api/bank-accounts', 'user', async ({ user }) => ({
    items: (await q(`SELECT id, user_id, bank_code, bank_name, '******' || COALESCE(account_last4, right(account_number,4)) AS account_number, account_name, verified FROM bank_accounts WHERE user_id=$1 ORDER BY created_at`, [user!.id])),
  })],
  ['POST', '/api/bank-accounts', 'user', async ({ user, body }) => {
    const u = user!
    await limit(`bk:${u.id}`, 30, 3600)
    const n = str(body.account_number, 10), c = str(body.bank_code, 10)
    if (!/^\d{10}$/.test(n) || !/^\d{3,6}$/.test(c)) throw bad('Enter a 10-digit account number and choose a bank.', { account_number: 'invalid' })
    if ((await q1(`SELECT count(*)::int AS n FROM bank_accounts WHERE user_id=$1`, [u.id]))!.n >= 3) throw conflict('You can save up to 3 bank accounts.', 'too_many_accounts')
    encryptField(n) // fail early with 503 if BANK_ENC_KEY is missing; never fall back to plaintext
    const r = await ps.resolveAccount(n, c); if (!r.ok) throw bad("We couldn't verify that account.", { account_number: 'unverified' }) // the name and bank come from Paystack, never from the browser
    const banks = await ps.listBanks(); const bank = banks.ok ? (banks.data as any[]).find((b) => String(b.code) === c) : null
    if (!bank) throw bad('Unknown bank.', { bank_code: 'invalid' })
    const enc = encryptField(n)
    try {
      const a = await q1(`INSERT INTO bank_accounts (user_id, bank_code, bank_name, account_number_enc, account_last4, account_fingerprint, account_name, verified) VALUES ($1,$2,$3,$4,$5,$6,$7,true) RETURNING id, user_id, bank_code, bank_name, '******' || account_last4 AS account_number, account_name, verified`, [u.id, c, bank.name, enc, n.slice(-4), fingerprint(c, n), r.data.account_name])
      return new Response(JSON.stringify({ bank_account: a }), { status: 201, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
    } catch (e: any) { if (e?.code === '23505') throw conflict('That account is already saved.', 'duplicate'); throw e }
  }],
  ['DELETE', '/api/bank-accounts/:id', 'user', async ({ user, params }) => {
    const r = await q1(`DELETE FROM bank_accounts WHERE id=$1 AND user_id=$2 RETURNING id`, [mustUuid(params.id), user!.id])
    if (!r) throw notFound('Bank account not found.'); return { ok: true }
  }],

  // ── payouts: the amount leaves the ledger at request time (held) and returns if rejected ──
  ['GET', '/api/payouts', 'user', async ({ user }) => ({ items: (await q(`SELECT * FROM payouts WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`, [user!.id])).map(payoutView) })],
  ['POST', '/api/payouts', ['artist', 'label', 'admin'], async ({ user, body, ip }) => {
    const u = user!
    await limit(`po:${u.id}`, 10, 3600)
    const amount = body.amount_cents, min = Number(await setting('min_payout_cents', 500))
    if (!Number.isInteger(amount) || amount <= 0) throw bad('Enter a valid payout amount.', { amount_cents: 'invalid' })
    if (amount < min) throw new HttpError(400, 'below_minimum', `Minimum payout is $${(min / 100).toFixed(2)}.`, { amount_cents: 'min' })
    const acct = await q1(`SELECT * FROM bank_accounts WHERE id=$1 AND user_id=$2 AND verified`, [typeof body.bank_account_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.bank_account_id) ? body.bank_account_id : '00000000-0000-0000-0000-000000000000', u.id])
    if (!acct) throw new HttpError(400, 'bank_required', 'Choose a verified bank account.', { bank_account_id: 'required' })
    const fx = await latestFx(); if (!fx) throw new HttpError(503, 'no_rate', 'Payouts are paused: no exchange rate has been set yet.')
    const p = await tx(async (d) => {
      await d.q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [u.id])
      if ((await balanceOf(u.id, d)) < amount) throw new HttpError(400, 'insufficient_balance', 'Payout cannot exceed your available balance.', { amount_cents: 'balance' })
      const payout = (await d.q1(`INSERT INTO payouts (user_id, amount_cents, fx_kobo_per_usd, amount_kobo, bank_code, bank_name, account_number_enc, account_name, account_last4) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [u.id, amount, fx.rate, kobo(amount, Number(fx.rate)), acct.bank_code, acct.bank_name, acct.account_number_enc ?? encryptField(acct.account_number), acct.account_name, acct.account_last4 ?? String(acct.account_number).slice(-4)]))!
      await d.q(`INSERT INTO ledger (user_id, payout_id, kind, amount_cents, memo) VALUES ($1,$2,'payout_hold',$3,'Payout request hold')`, [u.id, payout.id, -amount])
      await notify(u.id, 'Payout requested', 'Your payout is awaiting admin review.', payout.id, d)
      return payout
    })
    await audit(u.id, 'payout.request', p.id, { amount_cents: amount }, ip)
    return { payout: payoutView(p) }
  }],

  ['GET', '/api/admin/payouts', ['admin'], async () => ({
    items: (await q(`SELECT p.*, u.username FROM payouts p JOIN users u ON u.id=p.user_id ORDER BY (p.status='pending') DESC, p.created_at DESC LIMIT 500`)).map(payoutView),
  })],
  // Full account number for the admin who pays the transfer. Decrypted on demand, rate-limited, and audited.
  ['GET', '/api/admin/payouts/:id/account', ['admin'], async ({ user, params, ip }) => {
    await limit(`pa:${user!.id}`, 60, 3600)
    const p = await q1(`SELECT id, bank_name, bank_code, account_name, account_number, account_number_enc FROM payouts WHERE id=$1`, [mustUuid(params.id)])
    if (!p) throw notFound('Payout not found.')
    const number = p.account_number_enc ? decryptField(p.account_number_enc) : p.account_number
    await audit(user!.id, 'payout.account_revealed', p.id, {}, ip)
    return { bank_name: p.bank_name, bank_code: p.bank_code, account_name: p.account_name, account_number: number }
  }],
  ['POST', '/api/admin/payouts/:id/approve', ['admin'], async ({ user, params, ip }) => {
    const p = await q1(`UPDATE payouts SET status='approved', decided_by=$2, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *`, [mustUuid(params.id), user!.id])
    if (!p) throw conflict("That payout isn't pending.", 'invalid_status')
    await notify(p.user_id, 'Payout approved', 'Your payout was approved and will be sent shortly.', p.id)
    await audit(user!.id, 'payout.approved', p.id, {}, ip); return { payout: payoutView(p) }
  }],
  ['POST', '/api/admin/payouts/:id/paid', ['admin'], async ({ user, params, body, ip }) => {
    const ref = str(body.reference, 120); if (!ref) throw bad('Enter the transfer reference.', { reference: 'required' })
    const p = await q1(`UPDATE payouts SET status='paid', reference=$2, decided_by=$3, decided_at=now() WHERE id=$1 AND status IN ('pending','approved') RETURNING *`, [mustUuid(params.id), ref, user!.id])
    if (!p) throw conflict("That payout can't be marked paid.", 'invalid_status')
    await notify(p.user_id, 'Payout sent', `Your payout was sent. Reference ${ref}.`, p.id)
    await audit(user!.id, 'payout.paid', p.id, { reference: ref }, ip); return { payout: payoutView(p) }
  }],
  ['POST', '/api/admin/payouts/:id/reject', ['admin'], async ({ user, params, body, ip }) => {
    const reason = str(body.reason, 500); if (!reason) throw bad('A reason is required.', { reason: 'required' })
    const p = await tx(async (d) => {
      const row = await d.q1(`UPDATE payouts SET status='rejected', note=$2, decided_by=$3, decided_at=now() WHERE id=$1 AND status IN ('pending','approved') RETURNING *`, [mustUuid(params.id), reason, user!.id])
      if (!row) throw conflict("That payout can't be rejected.", 'invalid_status')
      await d.q(`INSERT INTO ledger (user_id, payout_id, kind, amount_cents, memo) VALUES ($1,$2,'payout_reversal',$3,$4)`, [row.user_id, row.id, row.amount_cents, `Payout reversal: ${reason}`])
      await notify(row.user_id, 'Payout rejected', reason, row.id, d)
      return row
    })
    await audit(user!.id, 'payout.rejected', p.id, { reason }, ip); return { payout: payoutView(p) }
  }],

  // ── statements ──
  ['POST', '/api/admin/statements/dry-run', ['admin'], async ({ user, body }) => {
    await limit(`statement-import:${user!.id}`, 60, 3600)
    const source = statementSource(body.source)
    const environment = body.environment ?? 'production'
    if (environment !== 'production' && environment !== 'sandbox') throw bad('Choose a valid statement environment.', { environment: 'invalid' })
    const reportPeriod = typeof body.report_period === 'string' ? body.report_period.trim() : ''
    if (source.key === 'once_app' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(reportPeriod)) throw bad('Choose a valid ONCE report month.', { report_period: 'invalid' })
    const p = await planStatement(body.csvRows)
    if (source.key === 'once_app' && p.period !== reportPeriod) throw bad('Every ONCE line must belong to the selected reporting month.', { report_period: 'mismatch' })
    const filename = `${source.label} — ${str(body.filename, 160) || 'royalties.csv'}`
    return { source: source.key, environment, filename, rows: p.rows, matched: p.matched.length, unmatched: p.unmatched.slice(0, 500), matched_rows: p.matched }
  }],
  ['POST', '/api/admin/statements/commit', ['admin'], async ({ user, body, ip }) => {
    await limit(`statement-import:${user!.id}`, 60, 3600)
    const source = statementSource(body.source)
    const environment = body.environment ?? 'production'
    if (environment !== 'production' && environment !== 'sandbox') throw bad('Choose a valid statement environment.', { environment: 'invalid' })
    if (environment !== 'production') throw new HttpError(403, 'sandbox_ledger_blocked', 'Sandbox reports can be previewed but never posted to the production royalty ledger.')
    const reportPeriod = typeof body.report_period === 'string' ? body.report_period.trim() : ''
    if (source.key === 'once_app' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(reportPeriod)) throw bad('Choose a valid ONCE report month.', { report_period: 'invalid' })
    const p = await planStatement(body.csvRows)
    if (source.key === 'once_app' && p.period !== reportPeriod) throw bad('Every ONCE line must belong to the selected reporting month.', { report_period: 'mismatch' })
    if (p.unmatched.length) throw new HttpError(400, 'unmatched_rows', `${p.unmatched.length} row(s) did not match. Fix the file and run the dry-run again.`)
    const filename = `${source.label} — ${str(body.filename, 160) || 'royalties.csv'}`
    const sourceReportKey = source.key === 'once_app' ? `once:${environment}:${reportPeriod}` : null
    const hash = createHash('sha256').update(JSON.stringify({ source: source.key, environment, reportPeriod, rows: p.matched })).digest('hex')
    let st
    try {
      st = await tx(async (d) => {
        const s = (await d.q1(`INSERT INTO statements (filename, content_hash, period, row_count, matched_count, total_cents, created_by, source, environment, source_report_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [filename, hash, p.period, p.rows, p.matched.length, p.total, user!.id, source.key, environment, sourceReportKey]))!
        for (const e of p.entries) await d.q(`INSERT INTO ledger (user_id, release_id, track_id, statement_id, kind, amount_cents, store, territory, period, memo) VALUES ($1,$2,$3,$4,'earning',$5,$6,$7,$8,$9)`, [e.user_id, e.release_id, e.track_id, s.id, e.cents, e.store, e.territory, e.period, e.memo])
        for (const uid of new Set(p.entries.map((e) => e.user_id))) await notify(uid, 'Royalty statement update', 'A royalty statement or correction was posted to your ledger.', s.id, d)
        return s
      })
    } catch (e: any) { if (e?.code === '23505') throw conflict('This exact statement was already imported.', 'duplicate_statement'); throw e }
    await audit(user!.id, 'statement.commit', st.id, { source: source.key, rows: p.rows, total_cents: p.total }, ip)
    return { statement: { id: st.id, filename: st.filename, source: st.source, environment: st.environment, rows: st.row_count, matched: st.matched_count, created_at: st.created_at, reversed: false } }
  }],
  ['GET', '/api/admin/statements', ['admin'], async () => ({
    items: (await q(`SELECT id, filename, source, environment, row_count AS rows, matched_count AS matched, created_at, (status='reversed') AS reversed FROM statements ORDER BY created_at DESC LIMIT 200`)),
  })],
  ['POST', '/api/admin/statements/:id/reverse', ['admin'], async ({ user, params, body, ip }) => {
    const reason = str(body.reason, 300) || 'Admin reversal'
    const st = await tx(async (d) => {
      const s = await d.q1(`UPDATE statements SET status='reversed', source_report_key=NULL WHERE id=$1 AND status='committed' RETURNING *`, [mustUuid(params.id)])
      if (!s) throw conflict("That statement can't be reversed.", 'already_reversed')
      await d.q(`INSERT INTO ledger (user_id, release_id, track_id, statement_id, kind, amount_cents, store, territory, period, memo)
        SELECT user_id, release_id, track_id, statement_id, 'reversal', -amount_cents, store, territory, period, 'Reversal: ' || memo FROM ledger e WHERE statement_id=$1 AND kind='earning' AND NOT EXISTS (SELECT 1 FROM ledger x WHERE x.kind='reversal' AND x.memo = 'Reversal of ' || e.id::text)`, [s.id])
      return s
    })
    await audit(user!.id, 'statement.reverse', st.id, { reason }, ip)
    return { statement: { id: st.id, filename: st.filename, rows: st.row_count, matched: st.matched_count, created_at: st.created_at, reversed: true } }
  }],
]
