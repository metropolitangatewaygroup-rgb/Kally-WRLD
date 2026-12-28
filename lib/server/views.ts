// JSON shapes the frontend contract expects (lib/api/schemas.ts).
import { db, type Db, type Row } from './db'

export type Role = 'artist' | 'label' | 'staff' | 'admin'
export const isStaff = (u: Row) => u.role === 'staff' || u.role === 'admin'

export async function userView(u: Row, d: Db = db) {
  let plan: string | null = null
  if (u.plan_id && u.plan_expires_at && new Date(u.plan_expires_at) > new Date()) plan = (await d.q1(`SELECT name FROM plans WHERE id=$1`, [u.plan_id]))?.name ?? null
  const workspace = await d.q1(`SELECT id, name, account_type FROM workspaces WHERE owner_id=$1`, [u.id])
  const w = await d.q1(`SELECT (SELECT COALESCE(SUM(remaining),0)::int FROM kc_lots WHERE user_id=$1 AND (expires_at IS NULL OR expires_at > now())) AS kc,
    (SELECT period FROM memberships WHERE user_id=$1 AND expires_at > now() ORDER BY expires_at DESC LIMIT 1) AS period,
    (SELECT expires_at FROM memberships WHERE user_id=$1 AND expires_at > now() ORDER BY expires_at DESC LIMIT 1) AS expires_at`, [u.id])
  return {
    kc_balance: Number(w?.kc ?? 0), membership: w?.period ? { period: w.period as string, expires_at: w.expires_at as string } : null,
    id: u.id, username: u.username, email: u.email, display_name: u.display_name ?? null, bio: u.bio ?? null,
    links: Array.isArray(u.links) ? u.links : [], role: u.role, status: u.status, onboarded: u.onboarded, plan: plan, credits: plan ? u.credits : 0,
    workspace: workspace ? { id: workspace.id, name: workspace.name, account_type: workspace.account_type } : null,
  }
}
export const usersView = (rows: Row[], d: Db = db) => Promise.all(rows.map((r) => userView(r, d)))

const REL_COLS = `r.id, r.owner_id, r.type, r.title, r.status, r.plan_id, r.payment_id, r.created_at, r.submitted_at,
  to_char(r.release_date,'YYYY-MM-DD') AS release_date, to_char(r.original_release_date,'YYYY-MM-DD') AS original_release_date,
  r.primary_artists, r.featured_artists, r.version, r.genre, r.subgenre, r.language, r.label_name, r.p_line, r.c_line, r.explicit,
  r.territories, r.rights_accepted, r.upc, r.staff_note, r.artwork_file_id, r.paid_via, r.claimed_by`
export const releaseSelect = (where: string) => `SELECT ${REL_COLS} FROM releases r WHERE ${where}`

export async function releaseViews(rows: Row[], d: Db = db) {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  // One query at a time: a transaction owns a single connection.
  const tracks = await d.q(`SELECT t.id, t.release_id, t.position, t.title, t.isrc, t.explicit, t.lyrics, t.instrumental, t.preview_start, t.contributors, t.songwriters, t.audio_file_id, f.meta->>'filename' AS audio_name, f.size AS audio_size
         FROM tracks t LEFT JOIN files f ON f.id=t.audio_file_id WHERE t.release_id = ANY($1) ORDER BY t.release_id, t.position`, [ids])
  const stores = await d.q(`SELECT rs.release_id, rs.store_id AS id, s.name, rs.status, rs.url, rs.reason FROM release_stores rs JOIN stores s ON s.id=rs.store_id WHERE rs.release_id = ANY($1) ORDER BY s.name`, [ids])
  const events = await d.q(`SELECT e.id, e.release_id, e.kind, e.note, e.created_at, COALESCE(u.username,'system') AS actor FROM release_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.release_id = ANY($1) ORDER BY e.created_at DESC, e.id`, [ids])
  const arts = await d.q(`SELECT id, meta FROM files WHERE id = ANY($1)`, [rows.map((r) => r.artwork_file_id).filter(Boolean)])
  const splits = tracks.length ? await d.q(`SELECT id, track_id, holder_user_id, invitee_email, bps, status FROM splits WHERE track_id = ANY($1) ORDER BY created_at, id`, [tracks.map((t) => t.id)]) : []
  const onceDeliveries = await d.q(`SELECT release_id,state,error_code,updated_at FROM once_release_submissions WHERE release_id=ANY($1)`, [ids])
  const onceByRelease = new Map(onceDeliveries.map((delivery) => [delivery.release_id, delivery]))
  const art = new Map(arts.map((a) => [a.id, a.meta]))
  return rows.map((r) => {
    const meta = r.artwork_file_id ? art.get(r.artwork_file_id) : null
    return {
      id: r.id, owner_id: r.owner_id, type: r.type, title: r.title, status: r.status, plan_id: r.plan_id, payment_id: r.payment_id,
      created_at: r.created_at, submitted_at: r.submitted_at, release_date: r.release_date, original_release_date: r.original_release_date,
      primary_artists: r.primary_artists, featured_artists: r.featured_artists, version: r.version, genre: r.genre, subgenre: r.subgenre,
      language: r.language, label_name: r.label_name, p_line: r.p_line, c_line: r.c_line, explicit: r.explicit, territories: r.territories,
      artwork_name: meta?.filename ?? null, artwork_valid: meta?.valid === true, rights_accepted: r.rights_accepted, upc: r.upc, staff_note: r.staff_note,
      once_delivery: onceByRelease.has(r.id) ? { state: onceByRelease.get(r.id)!.state, error_code: onceByRelease.get(r.id)!.error_code, updated_at: onceByRelease.get(r.id)!.updated_at } : null,
      tracks: tracks.filter((t) => t.release_id === r.id).map((t) => ({
        id: t.id, release_id: t.release_id, position: t.position, title: t.title, isrc: t.isrc, audio_name: t.audio_name ?? null, audio_size: t.audio_size ?? null,
        explicit: t.explicit, lyrics: t.lyrics ?? '', contributors: t.contributors, songwriters: t.songwriters ?? [], instrumental: t.instrumental, preview_start: t.preview_start,
        splits: splits.filter((s) => s.track_id === t.id).map((s) => ({ id: s.id, holder_user_id: s.holder_user_id, invitee_email: s.invitee_email, bps: s.bps, status: s.status })),
      })),
      stores: stores.filter((s) => s.release_id === r.id).map((s) => ({ id: s.id, name: s.name, status: s.status, url: s.url, reason: s.reason })),
      events: events.filter((e) => e.release_id === r.id).map((e) => ({ id: e.id, actor: e.actor, kind: e.kind, note: e.note, created_at: e.created_at })),
    }
  })
}
export async function releaseView(id: string, d: Db = db) {
  const r = await d.q1(releaseSelect('r.id=$1'), [id])
  return r ? (await releaseViews([r], d))[0] : null
}
export type ReleaseView = NonNullable<Awaited<ReturnType<typeof releaseView>>>

export const addEvent = (d: Db, releaseId: string, actorId: string | null, kind: string, note = '') =>
  d.q(`INSERT INTO release_events (release_id, actor_id, kind, note) VALUES ($1,$2,$3,$4)`, [releaseId, actorId, kind, note])

export const ledgerView = (r: Row) => ({ id: r.id, user_id: r.user_id, release_id: r.release_id, kind: r.kind, amount_cents: r.amount_cents, store: r.store, territory: r.territory, period: r.period, memo: r.memo, created_at: r.created_at })
export const payoutView = (p: Row) => ({ id: p.id, user_id: p.user_id, amount_cents: p.amount_cents, amount_kobo: p.amount_kobo, bank_name: p.bank_name, account_last4: p.account_last4, status: p.status, reference: p.reference, note: p.note, created_at: p.created_at })
