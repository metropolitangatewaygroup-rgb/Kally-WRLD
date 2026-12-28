// Staff review queue and manual distribution actions.
import { q, tx, type Db } from '../db'
import { HttpError, bad, notFound, conflict, str, mustUuid, ISRC_RE, validUpc } from '../http'
import { audit, notify } from '../util'
import { addEvent, releaseSelect, releaseViews, releaseView } from '../views'
import type { Route } from '../router'
import { isLegalWriterName, queueOnceSubmission, submitApprovedReleaseToOnce } from '../once-distribution'

const STAFF = ['staff', 'admin'] as ('staff' | 'admin')[]

async function lockRelease(d: Db, id: string) {
  const r = await d.q1(`SELECT * FROM releases WHERE id=$1 FOR UPDATE`, [mustUuid(id)])
  if (!r) throw notFound('Release not found.')
  return r
}

// Writes UPC / ISRCs after validating them. Tracks are matched by position order.
async function writeIdentifiers(d: Db, rel: any, body: Record<string, any>) {
  if (body.upc !== undefined) {
    const upc = typeof body.upc === 'string' ? body.upc.trim() : ''
    if (upc && !validUpc(upc)) throw bad('That UPC is not valid (12 or 13 digits with a correct check digit).', { upc: 'invalid' })
    try { await d.q(`UPDATE releases SET upc=$2 WHERE id=$1`, [rel.id, upc || null]) } catch (e: any) { if (e?.code === '23505') throw conflict('That UPC is already used by another release.', 'duplicate_upc'); throw e }
  }
  if (body.isrcs !== undefined) {
    if (!Array.isArray(body.isrcs)) throw bad('isrcs must be a list.', { isrcs: 'invalid' })
    const tracks = await d.q(`SELECT id FROM tracks WHERE release_id=$1 ORDER BY position, id`, [rel.id])
    if (body.isrcs.length > tracks.length) throw bad('More ISRCs than tracks.', { isrcs: 'count' })
    const seen = new Set<string>()
    for (let i = 0; i < tracks.length; i++) {
      const v = typeof body.isrcs[i] === 'string' ? body.isrcs[i].trim().toUpperCase().replace(/-/g, '') : ''
      if (v && !ISRC_RE.test(v)) throw bad(`Track ${i + 1}: that ISRC is not valid.`, { isrcs: `invalid:${i + 1}` })
      if (v && seen.has(v)) throw bad(`Track ${i + 1}: duplicate ISRC in this release.`, { isrcs: `duplicate:${i + 1}` })
      if (v) seen.add(v)
      try { await d.q(`UPDATE tracks SET isrc=$2 WHERE id=$1`, [tracks[i].id, v || null]) } catch (e: any) { if (e?.code === '23505') throw conflict(`Track ${i + 1}: that ISRC is already used elsewhere.`, 'duplicate_isrc'); throw e }
    }
  }
}

function deriveStatus(stores: Record<string, any>[]) {
  if (!stores.length) return 'approved'
  if (stores.every((s) => s.status === 'live')) return 'live'
  if (stores.some((s) => s.status === 'delivered' || s.status === 'live')) return 'distributing'
  return 'approved'
}

async function storeAction(user: any, releaseId: string, storeId: string, action: string, body: Record<string, any>, ip: string) {
  if (!['delivered', 'live', 'failed'].includes(action)) throw notFound()
  const out = await tx(async (d) => {
    const rel = await lockRelease(d, releaseId)
    if (!['approved', 'distributing', 'live'].includes(rel.status)) throw conflict('Stores can only be updated on an approved release.', 'invalid_status')
    const rs = await d.q1(`SELECT rs.*, s.name FROM release_stores rs JOIN stores s ON s.id=rs.store_id WHERE rs.release_id=$1 AND rs.store_id=$2`, [rel.id, mustUuid(storeId)])
    if (!rs) throw notFound('Store not found on this release.')
    const url = str(body.url, 500), reason = str(body.reason, 500)
    if (action === 'delivered') {
      if (url && !/^https?:\/\//i.test(url)) throw bad('Enter a valid store URL.', { url: 'invalid' })
      await d.q(`UPDATE release_stores SET status='delivered', url=COALESCE($3,url), delivered_at=COALESCE(delivered_at, now()), reason=NULL WHERE release_id=$1 AND store_id=$2`, [rel.id, rs.store_id, url || null])
    } else if (action === 'live') {
      if (url && !/^https?:\/\//i.test(url)) throw bad('Enter a valid store URL.', { url: 'invalid' })
      await d.q(`UPDATE release_stores SET status='live', url=COALESCE($3,url), delivered_at=COALESCE(delivered_at, now()), reason=NULL WHERE release_id=$1 AND store_id=$2`, [rel.id, rs.store_id, url || null])
    } else {
      if (!reason) throw bad('Say why delivery failed.', { reason: 'required' })
      await d.q(`UPDATE release_stores SET status='failed', reason=$3 WHERE release_id=$1 AND store_id=$2`, [rel.id, rs.store_id, reason])
    }
    // A failed store does not change the release status: the other stores continue and staff retry the failed one.
    const stores = await d.q(`SELECT status FROM release_stores WHERE release_id=$1`, [rel.id])
    const next = deriveStatus(stores)
    await d.q(`UPDATE releases SET status=$2 WHERE id=$1`, [rel.id, next])
    await addEvent(d, rel.id, user.id, `store_${action}`, `${rs.name}: ${action}${reason ? ` (${reason})` : ''}.`)
    if (next !== rel.status && (next === 'live' || (next === 'distributing' && rel.status === 'approved'))) await notify(rel.owner_id, next === 'live' ? 'Your release is live' : 'Your release is being delivered', `${rel.title}: ${next === 'live' ? 'live on all stores' : 'delivered to stores'}.`, rel.id, d)
    return rel.id
  })
  await audit(user.id, `store.${action}`, out, { store_id: storeId }, ip)
  return { release: await releaseView(out) }
}

export const routes: Route[] = [
  ['GET', '/api/staff/queue', STAFF, async () => {
    const rows = await q(releaseSelect(`r.status IN ('in_review','takedown_requested','approved','distributing') ORDER BY (r.status IN ('in_review','takedown_requested')) DESC, r.submitted_at NULLS LAST, r.created_at LIMIT 300`))
    return { items: await releaseViews(rows) }
  }],

  ['POST', '/api/staff/releases/:id/claim', STAFF, async ({ user, params, ip }) => {
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (!['in_review', 'takedown_requested'].includes(r.status)) throw conflict('Only releases in review can be claimed.', 'invalid_status')
      if (r.claimed_by && r.claimed_by !== user!.id && user!.role !== 'admin') throw conflict('Another reviewer has already claimed this release.', 'already_claimed')
      await d.q(`UPDATE releases SET claimed_by=$2 WHERE id=$1`, [r.id, user!.id])
      await addEvent(d, r.id, user!.id, 'claimed', `Claimed by ${user!.username}.`)
    })
    await audit(user!.id, 'release.claim', params.id, {}, ip)
    return { release: await releaseView(params.id) }
  }],

  ['PATCH', '/api/staff/releases/:id', STAFF, async ({ user, params, body, ip }) => {
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (!['in_review', 'approved', 'distributing', 'live', 'takedown_requested'].includes(r.status)) throw conflict("Identifiers can't be changed in this status.", 'invalid_status')
      await writeIdentifiers(d, r, body)
      await addEvent(d, r.id, user!.id, 'identifiers_updated', `UPC and track identifiers updated by ${user!.username}.`)
    })
    await audit(user!.id, 'release.identifiers', params.id, {}, ip)
    return { release: await releaseView(params.id) }
  }],

  ['POST', '/api/staff/releases/:id/approve', STAFF, async ({ user, params, body, ip }) => {
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (r.status !== 'in_review') throw conflict('Only releases in review can be approved.', 'invalid_status')
      await writeIdentifiers(d, r, body)
      const fresh = await d.q1(`SELECT upc FROM releases WHERE id=$1`, [r.id])
      const missing = await d.q1(`SELECT count(*)::int AS n FROM tracks WHERE release_id=$1 AND (isrc IS NULL OR isrc='')`, [r.id])
      const stores = await d.q1(`SELECT count(*)::int AS n FROM release_stores WHERE release_id=$1`, [r.id])
      if (!fresh!.upc || missing!.n > 0) throw new HttpError(400, 'identifiers_required', 'Add a UPC and an ISRC for every track before approval.')
      if (!stores!.n) throw new HttpError(400, 'stores_required', 'This release has no stores selected.')
      const onceEnabled = await queueOnceSubmission(d, r.id)
      if (onceEnabled) {
        const writerRows = await d.q(`SELECT songwriters FROM tracks WHERE release_id=$1`, [r.id])
        if (!writerRows.length || writerRows.some((track) => !Array.isArray(track.songwriters) || !track.songwriters.length || track.songwriters.some((writer: unknown) => !isLegalWriterName((writer as { name?: unknown })?.name)))) throw new HttpError(400, 'songwriters_required', 'Add each track’s valid songwriter legal name before approving for ONCE.')
      }
      await d.q(`UPDATE releases SET status='approved', staff_note=NULL, claimed_by=COALESCE(claimed_by,$2) WHERE id=$1`, [r.id, user!.id])
      await addEvent(d, r.id, user!.id, 'approve', `Approved by ${user!.username}.`)
      await notify(r.owner_id, 'Release approved', `${r.title} was approved${onceEnabled ? '; ONCE delivery is starting and may consume ONCE account credits.' : ' and is ready for distribution'}.`, r.id, d)
    })
    await audit(user!.id, 'release.approve', params.id, {}, ip)
    const once = await submitApprovedReleaseToOnce(params.id).catch(() => ({ state: 'unknown' as const }))
    return { release: await releaseView(params.id), once_submission: once }
  }],

  ['POST', '/api/staff/releases/:id/request-changes', STAFF, async ({ user, params, body, ip }) => {
    const reason = str(body.reason, 1000); if (!reason) throw bad('Tell the owner what to change.', { reason: 'required' })
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (r.status !== 'in_review') throw conflict('Only releases in review can be sent back.', 'invalid_status')
      await d.q(`UPDATE releases SET status='needs_changes', staff_note=$2 WHERE id=$1`, [r.id, reason])
      await addEvent(d, r.id, user!.id, 'request-changes', reason)
      await notify(r.owner_id, 'Changes requested', `${r.title}: ${reason}`, r.id, d)
    })
    await audit(user!.id, 'release.request_changes', params.id, {}, ip)
    return { release: await releaseView(params.id) }
  }],

  ['POST', '/api/staff/releases/:id/reject', STAFF, async ({ user, params, body, ip }) => {
    const reason = str(body.reason, 1000); if (!reason) throw bad('A reason is required.', { reason: 'required' })
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (!['in_review', 'needs_changes'].includes(r.status)) throw conflict("This release can't be rejected now.", 'invalid_status')
      await d.q(`UPDATE releases SET status='rejected', staff_note=$2 WHERE id=$1`, [r.id, reason])
      await addEvent(d, r.id, user!.id, 'reject', reason)
      await notify(r.owner_id, 'Release rejected', `${r.title}: ${reason}`, r.id, d)
    })
    await audit(user!.id, 'release.reject', params.id, {}, ip)
    return { release: await releaseView(params.id) }
  }],

  ['POST', '/api/staff/releases/:id/takedown/process', STAFF, async ({ user, params, body, ip }) => {
    await tx(async (d) => {
      const r = await lockRelease(d, params.id)
      if (r.status !== 'takedown_requested') throw conflict('No takedown is pending for this release.', 'invalid_status')
      await d.q(`UPDATE releases SET status='taken_down' WHERE id=$1`, [r.id])
      await addEvent(d, r.id, user!.id, 'takedown/process', str(body.reason, 500) || 'Takedown processed.')
      await notify(r.owner_id, 'Takedown processed', `${r.title} has been taken down.`, r.id, d)
    })
    await audit(user!.id, 'release.takedown_processed', params.id, {}, ip)
    return { release: await releaseView(params.id) }
  }],

  // The mock client used POST and PATCH for store updates; accept both.
  ...(['POST', 'PATCH'] as const).map((m): Route => [m, '/api/staff/releases/:id/stores/:storeId/:action', STAFF, async ({ user, params, body, ip }) => storeAction(user, params.id, params.storeId, params.action, body, ip)]),
]
