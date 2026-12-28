// Releases, tracks, splits, uploads, submit, takedown.
import { randomUUID } from 'node:crypto'
import { q, q1, tx, type Db, type Row } from '../db'
import { HttpError, bad, forbidden, notFound, conflict, str, strOrNull, strArr, isDate, mustUuid, isObj, ISRC_RE, EMAIL_RE } from '../http'
import { limit, audit, notify, setting } from '../util'
import { r2Config, presign, headObject, readHead, deleteObject } from '../r2'
import { imageSize, isWav, isFlac } from '../images'
import { addEvent, isStaff, releaseSelect, releaseViews, releaseView } from '../views'
import { isEditable, submitRelease, planFor, validateRelease } from '../submission'
import type { Route } from '../router'
import { isLegalWriterName } from '../once-distribution'
import { RIGHTS_DECLARATION_TEXT, RIGHTS_DECLARATION_VERSION, SPLIT_CONSENT_TEXT, SPLIT_CONSENT_VERSION } from '../../rights-consent'

const OWNERS = ['artist', 'label', 'admin'] as const
const AUDIO_TYPES = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave', 'audio/flac', 'audio/x-flac']
const IMG_TYPES = ['image/jpeg', 'image/png']
const MAX_ART_BYTES = 30 * 1024 * 1024

// Owner, staff/admin, or a label with an accepted roster link to the owner (read only).
export async function loadRelease(user: Row, id: string, { write = false }: { write?: boolean } = {}, d: Db = { q, q1 }) {
  mustUuid(id)
  const r = await d.q1(`SELECT * FROM releases WHERE id=$1`, [id])
  if (!r) throw notFound('Release not found.')
  if (r.owner_id === user.id) return r
  if (!write) {
    if (isStaff(user)) return r
    if (user.role === 'label' && await d.q1(`SELECT 1 AS x FROM roster WHERE label_id=$1 AND artist_id=$2 AND status='accepted'`, [user.id, r.owner_id])) return r
  }
  throw notFound('Release not found.')
}
const mustEdit = (r: Row) => { if (!isEditable(r.status)) throw conflict("This release can't be edited in its current status.", 'invalid_status') }

async function loadTrack(user: Row, id: string, d: Db = { q, q1 }) {
  mustUuid(id)
  const t = await d.q1(`SELECT t.*, r.owner_id, r.status AS release_status FROM tracks t JOIN releases r ON r.id=t.release_id WHERE t.id=$1`, [id])
  if (!t) throw notFound('Track not found.')
  return t
}
const mustOwnTrack = (user: Row, t: Row) => { if (t.owner_id !== user.id) throw notFound('Track not found.') }

async function resolveHolder(d: Db, ownerId: string, invitee: string) {
  const v = invitee.trim().toLowerCase().replace(/^@/, '')
  if (!v) throw bad('Enter a username or email for each collaborator.', { invitee: 'required' })
  const u = await d.q1(`SELECT id FROM users WHERE username=$1 OR lower(email)=$1 ORDER BY (username=$1) DESC LIMIT 1`, [v])
  if (u) return { holder: u.id as string, email: null as string | null }
  if (EMAIL_RE.test(v)) return { holder: null, email: v }
  throw bad(`No Kally user @${v}. Invite them by email address instead.`, { invitee: 'not_found' })
}


// Cover thumbnails for list and detail screens: short-lived signed GET links, null when storage isn't configured or no artwork yet.
async function withArtwork<T extends { id: string }>(items: T[]): Promise<(T & { artwork_url: string | null })[]> {
  const cfg = r2Config()
  if (cfg.missing.length || !items.length) return items.map((i) => ({ ...i, artwork_url: null }))
  const rows = await q(`SELECT r.id AS rid, f.key FROM releases r JOIN files f ON f.id=r.artwork_file_id WHERE r.id = ANY($1) AND f.status='complete'`, [items.map((i) => i.id)])
  const m = new Map(rows.map((r) => [r.rid as string, presign({ method: 'GET', key: r.key, expires: 3600, cfg })]))
  return items.map((i) => ({ ...i, artwork_url: m.get(i.id) ?? null }))
}

export const routes: Route[] = [
  ['GET', '/api/music/search', 'user', async ({ user, query }) => {
    const u = user!
    const releaseId = mustUuid(query.get('release_id'))
    const target = await q1(`SELECT * FROM releases WHERE id=$1 AND owner_id=$2`, [releaseId, u.id])
    if (!target) throw notFound('Release not found.')
    mustEdit(target)
    const search = str(query.get('q'), 80).trim()
    if (search.length < 2) return { items: [] }
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`
    const items = await q(`SELECT t.id, t.title, t.release_id, r.title AS release_title, r.type AS release_type, t.position, COALESCE(f.meta->>'filename', 'Audio file') AS audio_name
      FROM tracks t JOIN releases r ON r.id=t.release_id JOIN files f ON f.id=t.audio_file_id
      WHERE r.owner_id=$1 AND r.id<>$2 AND r.status IN ('draft','needs_changes')
        AND (t.title ILIKE $3 ESCAPE E'\\\\' OR f.meta->>'filename' ILIKE $3 ESCAPE E'\\\\' OR r.title ILIKE $3 ESCAPE E'\\\\')
      ORDER BY r.created_at DESC, t.position LIMIT 30`, [u.id, releaseId, pattern])
    return { items }
  }],

  ['GET', '/api/releases', 'user', async ({ user }) => {
    const u = user!
    const rows = isStaff(u)
      ? await q(releaseSelect('true') + ' ORDER BY r.created_at DESC LIMIT 500')
      : await q(releaseSelect(`r.owner_id=$1 OR (r.owner_id IN (SELECT artist_id FROM roster WHERE label_id=$1 AND status='accepted') AND $2='label')`) + ' ORDER BY r.created_at DESC LIMIT 500', [u.id, u.role])
    return { items: await withArtwork(await releaseViews(rows)) }
  }],

  ['POST', '/api/releases', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, body }) => {
    const u = user!
    await limit(`rel:${u.id}`, 30, 3600)
    if (!['single', 'ep', 'album'].includes(body.type)) throw bad('Choose Single, EP or Album.', { type: 'required' })
    const title = str(body.title, 200) || 'Untitled release'
    let planId: string | null = null
    if (body.plan_id) {
      const p = await q1(`SELECT id, entitlements FROM plans WHERE id=$1 AND active`, [str(body.plan_id, 40).match(/^[0-9a-f-]{36}$/i) ? body.plan_id : '00000000-0000-0000-0000-000000000000'])
      if (!p || p.entitlements?.release_type !== body.type) throw bad('Choose a plan that matches this release format.', { plan_id: 'plan' })
      planId = p.id
    }
    const id = await tx(async (d) => {
      const r = (await d.q1(`INSERT INTO releases (owner_id, type, title, plan_id, primary_artists, language) VALUES ($1,$2,$3,$4,$5,'English') RETURNING id`, [u.id, body.type, title, planId, JSON.stringify([u.display_name || u.username])]))!
      await addEvent(d, r.id, u.id, 'draft_created', 'Draft created.')
      return r.id as string
    })
    return { release: await releaseView(id) }
  }],

  ['GET', '/api/releases/:id', 'user', async ({ user, params }) => { await loadRelease(user!, params.id); const rel = await releaseView(params.id); return { release: rel ? (await withArtwork([rel]))[0] : rel } }],

  ['PATCH', '/api/releases/:id', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body, ip }) => {
    const u = user!
    const r = await loadRelease(u, params.id, { write: true }); mustEdit(r)
    const rightsAccepted = body.rights_accepted === true
    const rightsChanged = 'rights_accepted' in body && rightsAccepted !== r.rights_accepted
    if (rightsAccepted && body.rights_version !== RIGHTS_DECLARATION_VERSION) throw bad('Review and confirm the current rights declaration before continuing.', { rights_accepted: 'confirmation_required' })
    const sets: string[] = [], vals: unknown[] = [params.id]
    const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`) }
    if ('title' in body) { const t = str(body.title, 200); if (!t) throw bad('Add a release title.', { title: 'details' }); set('title', t) }
    const newType = 'type' in body ? body.type : r.type
    if (!['single', 'ep', 'album'].includes(newType)) throw bad('Choose Single, EP or Album.', { type: 'required' })
    if ('type' in body && body.type !== r.type) set('type', body.type)
    if ('plan_id' in body || newType !== r.type) {
      const pid = 'plan_id' in body ? body.plan_id : r.plan_id
      if (pid) { const p = await q1(`SELECT id, entitlements FROM plans WHERE id=$1 AND active`, [typeof pid === 'string' && /^[0-9a-f-]{36}$/i.test(pid) ? pid : '00000000-0000-0000-0000-000000000000']); if (!p || p.entitlements?.release_type !== newType) throw bad('Choose a plan that matches this release format.', { plan_id: 'plan' }); set('plan_id', p.id) } else set('plan_id', null)
    }
    if ('primary_artists' in body) { const a = strArr(body.primary_artists, 10); if (!a.length) throw bad('Add at least one primary artist.', { primary_artists: 'details' }); set('primary_artists', JSON.stringify(a)) }
    if ('featured_artists' in body) set('featured_artists', JSON.stringify(strArr(body.featured_artists, 10)))
    for (const [k, max] of [['version', 100], ['genre', 60], ['subgenre', 60], ['language', 40], ['label_name', 120], ['p_line', 200], ['c_line', 200]] as const) if (k in body) set(k, strOrNull(body[k], max))
    for (const k of ['release_date', 'original_release_date'] as const) if (k in body) { if (body[k] !== null && !isDate(body[k])) throw bad('Use a valid date.', { [k]: 'details' }); set(k, body[k]) }
    if ('explicit' in body) set('explicit', body.explicit === true)
    if ('territories' in body) { const t = strArr(body.territories, 250, 40); set('territories', JSON.stringify(t.length ? t : ['worldwide'])) }
    if ('rights_accepted' in body) set('rights_accepted', rightsAccepted)
    // A UPC the artist enters is only kept in draft. Once staff assign one it is theirs to change.
    if ('upc' in body && r.status === 'draft') { const upc = strOrNull(body.upc, 14); if (upc && !/^\d{12,13}$/.test(upc)) throw bad('UPC must be 12 or 13 digits.', { upc: 'details' }); set('upc', upc) }
    if ('artwork_file_id' in body) {
      const f = await q1(`SELECT id, meta FROM files WHERE id=$1 AND owner_id=$2 AND kind='artwork' AND status='complete'`, [mustUuid(body.artwork_file_id), u.id])
      if (!f || f.meta?.valid !== true) throw bad('That artwork has not been verified. Upload it again.', { artwork: 'artwork' })
      set('artwork_file_id', f.id)
    }
    try {
      await tx(async (d) => {
        if (sets.length) await d.q(`UPDATE releases SET ${sets.join(', ')} WHERE id=$1`, vals)
        if (rightsChanged) {
          const accepted = rightsAccepted
          await addEvent(d, r.id, u.id, accepted ? 'rights_accepted' : 'rights_revoked', accepted ? `Accepted ${RIGHTS_DECLARATION_VERSION}: ${RIGHTS_DECLARATION_TEXT}` : 'Revoked release rights confirmation.')
          await audit(u.id, accepted ? 'rights.release_accepted' : 'rights.release_revoked', r.id, { version: RIGHTS_DECLARATION_VERSION, accepted, declaration: accepted ? RIGHTS_DECLARATION_TEXT : null }, ip, d)
        }
        if (Array.isArray(body.stores)) {
          const ids = [...new Set(body.stores.map((s: any) => (typeof s === 'string' ? s : s?.id)).filter((x: unknown) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x as string)))] as string[]
          const ok = (await d.q(`SELECT id FROM stores WHERE id = ANY($1) AND active`, [ids])).map((x) => x.id)
          await d.q(`DELETE FROM release_stores WHERE release_id=$1 AND status='pending' AND NOT (store_id = ANY($2))`, [params.id, ok])
          await d.q(`INSERT INTO release_stores (release_id, store_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [params.id, ok])
        }
      })
    } catch (e: any) { if (e?.code === '23505') throw conflict('That UPC is already used by another release.', 'upc_taken'); throw e }
    return { release: await releaseView(params.id) }
  }],

  ['DELETE', '/api/releases/:id', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, ip }) => {
    const current = await loadRelease(user!, params.id, { write: true })
    await tx(async (d) => {
      const release = await d.q1(`SELECT * FROM releases WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [current.id, user!.id])
      if (!release) throw notFound('Release not found.')
      if (!['draft', 'needs_changes'].includes(release.status)) throw conflict('Only a draft or a returned release can be deleted.', 'invalid_status')
      if (release.paid_via) throw conflict('This release has already been paid for or a membership credit has been used. It cannot be deleted.', 'paid')
      const pending = await d.q1(`SELECT 1 AS x FROM payments WHERE release_id=$1 AND status='pending' AND created_at > now() - interval '2 hours'`, [release.id])
      if (pending) throw conflict('Payment is still in progress for this draft. Try again shortly.', 'payment_pending')
      if (await d.q1(`SELECT 1 AS x FROM payments WHERE release_id=$1 AND status='success'`, [release.id])) throw conflict('This release has been paid for and cannot be deleted.', 'paid')
      await d.q(`UPDATE payments SET release_id=NULL WHERE release_id=$1`, [release.id])
      await d.q(`DELETE FROM releases WHERE id=$1`, [release.id])
    })
    await audit(user!.id, 'release.deleted', current.id, {}, ip)
    return { ok: true }
  }],

  ['POST', '/api/releases/:id/submit', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params }) => {
    const r = await loadRelease(user!, params.id, { write: true })
    if (r.status === 'in_review') return { release: await releaseView(r.id) } // idempotent
    if (!isEditable(r.status)) throw conflict('This release has already been submitted.', 'invalid_status')
    if (!r.paid_via) throw new HttpError(402, 'payment_required', 'Complete payment before submitting this release.')
    await tx((d) => submitRelease(d, r.id, user!.id, r.paid_via, null))
    return { release: await releaseView(r.id) }
  }],

  ['POST', '/api/releases/:id/takedown', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body, ip }) => {
    const r = await loadRelease(user!, params.id, { write: true })
    if (!['approved', 'distributing', 'live'].includes(r.status)) throw conflict('A takedown can only be requested for an approved or live release.', 'invalid_status')
    await tx(async (d) => { await d.q(`UPDATE releases SET status='takedown_requested' WHERE id=$1`, [r.id]); await addEvent(d, r.id, user!.id, 'takedown_requested', str(body.reason, 500) || 'Takedown requested by the owner.') })
    await audit(user!.id, 'release.takedown_requested', r.id, {}, ip)
    return { release: await releaseView(r.id) }
  }],

  ['GET', '/api/releases/:id/timeline', 'user', async ({ user, params }) => { await loadRelease(user!, params.id); return { items: (await releaseView(params.id))!.events } }],

  // Short-lived signed links so owners and staff can preview audio and artwork straight from R2.
  ['GET', '/api/releases/:id/media', 'user', async ({ user, params }) => {
    const r = await loadRelease(user!, params.id)
    const cfg = r2Config()
    if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'File storage is not configured yet.')
    const files = await q(`SELECT 'artwork' AS k, f.key, f.id AS ref, f.content_type FROM files f WHERE f.id=$1
      UNION ALL SELECT 'track', f.key, t.id, f.content_type FROM tracks t JOIN files f ON f.id=t.audio_file_id WHERE t.release_id=$2`, [r.artwork_file_id, r.id])
    const out: { artwork_url: string | null; tracks: Record<string, string> } = { artwork_url: null, tracks: {} }
    for (const f of files) { const url = presign({ method: 'GET', key: f.key, expires: 900, cfg }); if (f.k === 'artwork') out.artwork_url = url; else out.tracks[f.ref] = url }
    return out
  }],

  // ── tracks ──
  ['POST', '/api/releases/:id/tracks', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body }) => {
    const u = user!
    const r = await loadRelease(u, params.id, { write: true }); mustEdit(r)
    const file = await q1(`SELECT * FROM files WHERE id=$1 AND owner_id=$2 AND kind='audio' AND status='complete'`, [mustUuid(body.file_id), u.id])
    if (!file) throw bad('Upload the audio file first, then add it to the release.', { file_id: 'required' })
    const filename = String(file.meta?.filename ?? 'track.wav')
    const track = await tx(async (d) => {
      await d.q(`SELECT 1 FROM releases WHERE id=$1 FOR UPDATE`, [r.id]) // serialise concurrent adds
      const n = (await d.q1(`SELECT count(*)::int AS n, COALESCE(max(position),0)::int AS m FROM tracks WHERE release_id=$1`, [r.id]))!
      if (n.n >= 100) throw conflict('A release can have at most 100 tracks.', 'too_many_tracks')
      const title = str(body.title, 200) || filename.replace(/\.[^.]+$/, '').slice(0, 200) || 'Untitled track'
      let t: Row
      try {
        t = (await d.q1(`INSERT INTO tracks (release_id, position, title, explicit, audio_file_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [r.id, n.m + 1, title, body.explicit === true, file.id]))!
      } catch (e: any) { if (e?.code === '23505') throw conflict('That audio file is already attached to a track.', 'file_in_use'); throw e }
      await d.q(`INSERT INTO splits (track_id, holder_user_id, bps, status) VALUES ($1,$2,10000,'accepted')`, [t.id, u.id])
      return t
    })
    const rel = (await releaseView(r.id))!
    return { track: rel.tracks.find((t) => t.id === track.id) }
  }],

  ['POST', '/api/releases/:id/tracks/import', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body }) => {
    const u = user!
    const target = await loadRelease(u, params.id, { write: true }); mustEdit(target)
    const trackId = mustUuid(body.track_id)
    const track = await loadTrack(u, trackId)
    mustOwnTrack(u, track)
    if (track.release_id === target.id) throw conflict('That track is already in this release.', 'already_in_release')
    if (!track.audio_file_id) throw conflict('This track has no audio file to move.', 'missing_audio')
    const result = await tx(async (d) => {
      const locked = await d.q(`SELECT id, owner_id, status, title FROM releases WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[target.id, track.release_id]])
      const destination = locked.find((release) => release.id === target.id)
      const source = locked.find((release) => release.id === track.release_id)
      if (!destination || !source || destination.owner_id !== u.id || source.owner_id !== u.id) throw notFound('Track not found.')
      mustEdit(destination); mustEdit(source)
      const stillOwned = await d.q1(`SELECT id FROM tracks WHERE id=$1 AND release_id=$2 FOR UPDATE`, [track.id, source.id])
      if (!stillOwned) throw notFound('Track not found.')
      const nextPosition = await d.q1(`SELECT COALESCE(max(position),0)::int + 1 AS position FROM tracks WHERE release_id=$1`, [destination.id])
      await d.q(`UPDATE tracks SET release_id=$2, position=$3 WHERE id=$1`, [track.id, destination.id, nextPosition!.position])
      const remaining = await d.q(`SELECT id FROM tracks WHERE release_id=$1 ORDER BY position, id`, [source.id])
      for (let index = 0; index < remaining.length; index++) await d.q(`UPDATE tracks SET position=$2 WHERE id=$1`, [remaining[index].id, index + 1])
      await addEvent(d, destination.id, u.id, 'track_moved_in', `Track moved from “${source.title ?? 'another draft'}”.`)
      await addEvent(d, source.id, u.id, 'track_moved_out', `Track moved to “${destination.title}”.`)
      return track.id
    })
    return { track_id: result, release: await releaseView(target.id) }
  }],

  ['PATCH', '/api/tracks/:id', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body }) => {
    const t = await loadTrack(user!, params.id); mustOwnTrack(user!, t)
    if (!isEditable(t.release_status)) throw conflict("This release can't be edited in its current status.", 'invalid_status')
    await tx(async (d) => {
      await d.q(`SELECT 1 FROM releases WHERE id=$1 FOR UPDATE`, [t.release_id])
      const sets: string[] = [], vals: unknown[] = [t.id]
      const set = (c: string, v: unknown) => { vals.push(v); sets.push(`${c}=$${vals.length}`) }
      if ('title' in body) { const s = str(body.title, 200); if (!s) throw bad('Track title is required.', { title: 'tracks' }); set('title', s) }
      if ('isrc' in body) { const s = body.isrc === null || body.isrc === '' ? null : str(body.isrc, 12).toUpperCase().replace(/-/g, ''); if (s && !ISRC_RE.test(s)) throw bad('ISRC must look like NGXXX2600001.', { isrc: 'tracks' }); set('isrc', s) }
      if ('explicit' in body) set('explicit', body.explicit === true)
      if ('lyrics' in body) set('lyrics', body.lyrics === null ? null : str(body.lyrics, 100_000))
      if ('instrumental' in body) set('instrumental', body.instrumental === true)
      if ('preview_start' in body) { if (!Number.isInteger(body.preview_start) || body.preview_start < 0 || body.preview_start > 36000) throw bad('Preview start must be a whole number of seconds.', { preview_start: 'tracks' }); set('preview_start', body.preview_start) }
      if ('contributors' in body) {
        if (!Array.isArray(body.contributors) || body.contributors.length > 30) throw bad('Too many contributors.', { contributors: 'tracks' })
        set('contributors', JSON.stringify(body.contributors.map((c: any) => ({ name: str(c?.name, 120), role: str(c?.role, 60) })).filter((c: any) => c.name && c.role)))
      }
      if ('songwriters' in body) {
        if (!Array.isArray(body.songwriters) || body.songwriters.length > 20) throw bad('Add up to 20 songwriter legal names.', { songwriters: 'invalid' })
        const writers = body.songwriters.map((writer: any) => str(writer?.name, 160))
        if (writers.some((name: string) => !isLegalWriterName(name))) throw bad('Enter each songwriter’s full legal name (at least two complete name parts).', { songwriters: 'legal_name' })
        set('songwriters', JSON.stringify(writers.map((name: string) => ({ name }))))
      }
      try { if (sets.length) await d.q(`UPDATE tracks SET ${sets.join(', ')} WHERE id=$1`, vals) }
      catch (e: any) { if (e?.code === '23505') throw conflict('That ISRC is already used by another track.', 'isrc_taken'); throw e }
      if ('position' in body) {
        if (!Number.isInteger(body.position) || body.position < 1) throw bad('Invalid position.', { position: 'tracks' })
        const all = await d.q(`SELECT id, position FROM tracks WHERE release_id=$1 ORDER BY position, id`, [t.release_id])
        const from = all.findIndex((x) => x.id === t.id), to = Math.min(body.position, all.length) - 1
        const [moved] = all.splice(from, 1); all.splice(to, 0, moved)
        for (let i = 0; i < all.length; i++) if (all[i].position !== i + 1) await d.q(`UPDATE tracks SET position=$2 WHERE id=$1`, [all[i].id, i + 1])
      }
    })
    const rel = (await releaseView(t.release_id))!
    return { track: rel.tracks.find((x) => x.id === t.id) }
  }],

  ['DELETE', '/api/tracks/:id', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params }) => {
    const t = await loadTrack(user!, params.id); mustOwnTrack(user!, t)
    if (!isEditable(t.release_status)) throw conflict("This release can't be edited in its current status.", 'invalid_status')
    await tx(async (d) => {
      await d.q(`SELECT 1 FROM releases WHERE id=$1 FOR UPDATE`, [t.release_id])
      await d.q(`DELETE FROM tracks WHERE id=$1`, [t.id])
      const rest = await d.q(`SELECT id FROM tracks WHERE release_id=$1 ORDER BY position, id`, [t.release_id])
      for (let i = 0; i < rest.length; i++) await d.q(`UPDATE tracks SET position=$2 WHERE id=$1`, [rest[i].id, i + 1])
    })
    return { ok: true }
  }],

  // ── splits ──
  ['GET', '/api/tracks/:id/splits', 'user', async ({ user, params }) => {
    const t = await loadTrack(user!, params.id)
    const mine = await q1(`SELECT 1 AS x FROM splits WHERE track_id=$1 AND holder_user_id=$2`, [t.id, user!.id])
    if (t.owner_id !== user!.id && !isStaff(user!) && !mine) throw notFound('Track not found.')
    return { items: await q(`SELECT id, holder_user_id, invitee_email, bps, status FROM splits WHERE track_id=$1 ORDER BY created_at, id`, [t.id]) }
  }],

  ['PUT', '/api/tracks/:id/splits', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params, body }) => {
    const u = user!
    const t = await loadTrack(u, params.id); mustOwnTrack(u, t)
    if (!isEditable(t.release_status)) throw conflict("This release can't be edited in its current status.", 'invalid_status')
    const list = Array.isArray(body.splits) ? body.splits : []
    if (!list.length || list.length > 10) throw bad('Add between 1 and 10 collaborators.', { splits: 'splits' })
    if (list.some((s: any) => !Number.isInteger(s?.bps) || s.bps < 1 || s.bps > 10000)) throw bad('Each share must be between 0.01% and 100%.', { splits: 'splits' })
    if (list.reduce((a: number, s: any) => a + s.bps, 0) !== 10000) throw bad('Track splits must add up to exactly 100%.', { splits: 'splits' })
    const notices: { holder: string; id: string; bps: number }[] = []
    await tx(async (d) => {
      await d.q(`SELECT 1 FROM tracks WHERE id=$1 FOR UPDATE`, [t.id])
      const existing = await d.q(`SELECT id, holder_user_id, invitee_email, bps, status FROM splits WHERE track_id=$1`, [t.id])
      const keep = new Set<string>(); const seen = new Set<string>()
      for (const s of list) {
        const { holder, email } = await resolveHolder(d, u.id, str(s.invitee, 255))
        const key = holder ?? `e:${email}`
        if (seen.has(key)) throw bad('Each collaborator can appear only once per track.', { splits: 'splits' }); seen.add(key)
        const status = holder === u.id ? 'accepted' : 'pending'
        const prior = existing.find((e) => (holder ? e.holder_user_id === holder : e.invitee_email === email))
        if (prior) { keep.add(prior.id); await d.q(`UPDATE splits SET bps=$2, status=$3 WHERE id=$1`, [prior.id, s.bps, prior.bps === s.bps ? prior.status : status]); if (prior.bps !== s.bps && holder && holder !== u.id) notices.push({ holder, id: prior.id, bps: s.bps }) }
        else { const ins = (await d.q1(`INSERT INTO splits (track_id, holder_user_id, invitee_email, bps, status) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [t.id, holder, email, s.bps, status]))!; keep.add(ins.id); if (holder && holder !== u.id) notices.push({ holder, id: ins.id, bps: s.bps }) }
      }
      await d.q(`DELETE FROM splits WHERE track_id=$1 AND NOT (id = ANY($2))`, [t.id, [...keep]])
      await addEvent(d, t.release_id, u.id, 'split_invited', `Updated splits for ${t.title}.`)
      for (const n of notices) await notify(n.holder, 'Split invitation', `${u.display_name || u.username} invited you to ${(n.bps / 100).toFixed(2)}% of "${t.title}".`, n.id, d)
    })
    return { items: await q(`SELECT id, holder_user_id, invitee_email, bps, status FROM splits WHERE track_id=$1 ORDER BY created_at, id`, [t.id]) }
  }],

  ['POST', '/api/splits/:id/accept', 'user', async ({ user, params, body, ip }) => {
    const u = user!
    const s = await q1(`SELECT s.*, t.title, t.release_id, r.owner_id FROM splits s JOIN tracks t ON t.id=s.track_id JOIN releases r ON r.id=t.release_id WHERE s.id=$1`, [mustUuid(params.id)])
    if (!s) throw notFound('Split invitation not found.')
    const mine = s.holder_user_id === u.id || (!s.holder_user_id && s.invitee_email && s.invitee_email.toLowerCase() === String(u.email).toLowerCase())
    if (!mine) throw notFound('Split invitation not found.')
    if (body.version !== SPLIT_CONSENT_VERSION || body.confirm !== true) throw bad('Review and confirm the current split terms before accepting.', { confirmation: 'required' })
    if (s.status === 'accepted') return { ok: true }
    const accepted = await tx(async (d) => {
      const changed = await d.q1(`UPDATE splits SET status='accepted', holder_user_id=$2, invitee_email=NULL WHERE id=$1 AND status='pending' RETURNING id`, [s.id, u.id])
      if (!changed) return false
      await addEvent(d, s.release_id, u.id, 'split_accepted', `${u.username} accepted their ${(s.bps / 100).toFixed(2)}% split invitation.`)
      await audit(u.id, 'rights.split_accepted', s.id, { version: SPLIT_CONSENT_VERSION, track_id: s.track_id, release_id: s.release_id, bps: s.bps, consent: SPLIT_CONSENT_TEXT }, ip, d)
      await notify(s.owner_id, 'Split accepted', `${u.username} accepted their share of "${s.title}".`, null, d)
      return true
    })
    if (!accepted) return { ok: true }
    return { ok: true }
  }],

  // ── uploads (browser -> R2 direct) ──
  ['POST', '/api/uploads/presign', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, body }) => {
    const u = user!
    await limit(`up:${u.id}`, 300, 3600)
    const cfg = r2Config(); if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'File storage is not configured yet.')
    const kind = body.kind, name = str(body.filename, 255), size = body.size, ct = str(body.contentType, 100).toLowerCase()
    if (kind !== 'audio' && kind !== 'artwork') throw bad('Invalid upload type.', { kind: 'invalid' })
    if (!Number.isInteger(size) || size <= 0) throw bad('The file is empty.', { size: 'invalid' })
    const maxMb = Number(await setting<number>('max_audio_mb', 200))
    if (kind === 'audio') {
      if (!/\.(wav|flac)$/i.test(name)) throw bad('Audio must be WAV or FLAC.', { filename: 'invalid_audio' })
      if (!AUDIO_TYPES.includes(ct)) throw bad('Audio must be WAV or FLAC.', { contentType: 'invalid_audio' })
      if (size > maxMb * 1024 * 1024) throw bad(`Audio is over the ${maxMb} MB upload limit.`, { size: 'file_too_large' })
    } else {
      if (!/\.(jpe?g|png)$/i.test(name) || !IMG_TYPES.includes(ct)) throw bad('Artwork must be a JPG or PNG image.', { filename: 'invalid_image' })
      if (size > MAX_ART_BYTES) throw bad('Artwork is too large (max 30 MB).', { size: 'file_too_large' })
    }
    const safe = name.replace(/[\\/]/g, '_').replace(/\.{2,}/g, '_').replace(/[^\w.\- ]+/g, '_').slice(0, 120)
    const ext = (/\.[A-Za-z0-9]+$/.exec(safe)?.[0] ?? '').toLowerCase()
    const key = `u/${u.id}/${kind}/${randomUUID()}${ext}`
    const f = (await q1(`INSERT INTO files (owner_id, kind, key, size, content_type, meta) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [u.id, kind, key, size, ct, JSON.stringify({ filename: safe })]))!
    return { url: presign({ method: 'PUT', key, contentType: ct, expires: 900, cfg }), fileId: f.id }
  }],

  ['POST', '/api/uploads/:fileId/complete', OWNERS as unknown as ('artist' | 'label' | 'admin')[], async ({ user, params }) => {
    const u = user!
    const f = await q1(`SELECT * FROM files WHERE id=$1 AND owner_id=$2`, [mustUuid(params.fileId), u.id])
    if (!f) throw notFound('File not found.')
    if (f.status === 'complete') return { file: { id: f.id, status: 'complete', kind: f.kind } }
    await limit(`upc:${u.id}`, 300, 3600)
    const cfg = r2Config(); if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'File storage is not configured yet.')
    const head = await headObject(f.key, cfg)
    if (!head) throw bad('The upload did not arrive. Please try again.', { file: 'missing' })
    if (head.size !== Number(f.size)) { await deleteObject(f.key, cfg); throw bad('The uploaded file size does not match. Please try again.', { file: 'size_mismatch' }) }
    const bytes = await readHead(f.key, f.kind === 'artwork' ? 262_144 : 16, cfg)
    if (!bytes) throw bad('The upload could not be read. Please try again.', { file: 'unreadable' })
    const meta: Record<string, unknown> = { ...f.meta }
    if (f.kind === 'audio') {
      const wav = isWav(bytes), flac = isFlac(bytes)
      const ext = /\.(wav|flac)$/i.exec(String(f.meta?.filename))?.[1]?.toLowerCase()
      if (!(ext === 'wav' ? wav : flac)) { await deleteObject(f.key, cfg); await q(`DELETE FROM files WHERE id=$1`, [f.id]); throw bad('That file is not a real WAV or FLAC. Export it again from your DAW.', { file: 'invalid_audio' }) }
      meta.format = wav ? 'wav' : 'flac'
    } else {
      const img = imageSize(bytes)
      const sizeOk = !!img && img.width === 3000 && img.height === 3000
      const typeOk = !!img && ((img.type === 'png' && f.content_type === 'image/png') || (img.type === 'jpeg' && f.content_type === 'image/jpeg'))
      if (!sizeOk || !typeOk) { await deleteObject(f.key, cfg); await q(`DELETE FROM files WHERE id=$1`, [f.id]); throw bad(img ? `Artwork must be exactly 3000 × 3000 pixels (this one is ${img.width} × ${img.height}).` : 'We could not read that image.', { file: 'invalid_image' }) }
      Object.assign(meta, { valid: true, width: img!.width, height: img!.height })
    }
    await q(`UPDATE files SET status='complete', meta=$2 WHERE id=$1`, [f.id, JSON.stringify(meta)])
    return { file: { id: f.id, status: 'complete', kind: f.kind } }
  }],
]
export { validateRelease, planFor }
