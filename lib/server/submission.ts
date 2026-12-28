// Release submission rules. Used by submit, use-credit and payment confirmation so they can never disagree.
import { HttpError } from './http'
import { setting, notify } from './util'
import { addEvent, releaseView, type ReleaseView } from './views'
import type { Db, Row } from './db'
import { spendKc } from './kc'

export const TRACK_LIMITS = { single: [1, 3], ep: [4, 7], album: [8, 29] } as const
export const isEditable = (status: string) => status === 'draft' || status === 'needs_changes'

export async function planFor(d: Db, release: { plan_id: string | null; type: string }) {
  const plan = release.plan_id ? await d.q1(`SELECT * FROM plans WHERE id=$1 AND active`, [release.plan_id]) : null
  if (!plan || plan.entitlements?.release_type !== release.type) throw new HttpError(400, 'validation_error', 'Choose an active plan that matches this release format.', { plan_id: 'plan' })
  return plan
}

// Throws a field-mapped 400 for the first problem found. `fields` values are wizard step ids.
export async function validateRelease(d: Db, rel: ReleaseView, { needPlan = true }: { needPlan?: boolean } = {}): Promise<Row | null> {
  const fail = (message: string, fields: Record<string, string>): never => { throw new HttpError(400, 'validation_error', message, fields) }
  if (!rel.title.trim() || !rel.primary_artists.length) fail('Add a release title and primary artist.', { title: 'details' })
  if (!rel.release_date) fail('Choose a release date.', { release_date: 'details' })
  const lead = Number(await setting<number>('lead_time_days', 7, d))
  const earliest = new Date(); earliest.setUTCHours(0, 0, 0, 0); earliest.setUTCDate(earliest.getUTCDate() + lead)
  if (new Date(`${rel.release_date}T00:00:00Z`) < earliest) fail(`Choose a date at least ${lead} days from today.`, { release_date: 'details' })
  const [min, max] = TRACK_LIMITS[rel.type as keyof typeof TRACK_LIMITS]
  if (rel.tracks.length < min || rel.tracks.length > max) fail(`The ${rel.type} track count is not valid.`, { tracks: 'tracks' })
  if (!rel.artwork_name || !rel.artwork_valid) fail('Artwork must be verified as a 3000 × 3000 JPG or PNG.', { artwork: 'artwork' })
  if (!rel.rights_accepted) fail('Confirm that you control the rights to this release.', { rights: 'review' })
  if (!rel.stores.length) fail('Select at least one store.', { stores: 'distribution' })
  const maxMb = Number(await setting<number>('max_audio_mb', 200, d))
  for (const t of rel.tracks) {
    if (!t.audio_name || !/\.(wav|flac)$/i.test(t.audio_name) || !t.audio_size || t.audio_size > maxMb * 1024 * 1024) fail(`${t.title} needs a valid WAV or FLAC upload within the size limit.`, { tracks: 'tracks' })
    if (t.splits.reduce((s, x) => s + x.bps, 0) !== 10000) fail(`Splits for ${t.title} must total exactly 100.00%.`, { splits: 'splits' })
  }
  return needPlan ? planFor(d, rel) : null // a membership credit replaces the per-release plan
}

// Re-validates and moves a paid release into review. Caller holds the transaction.
export async function submitRelease(d: Db, releaseId: string, actorId: string, via: 'payment' | 'credit' | 'kc', paymentId: string | null) {
  const locked = await d.q1(`SELECT * FROM releases WHERE id=$1 FOR UPDATE`, [releaseId])
  if (!locked) throw new HttpError(404, 'not_found', 'Release not found.')
  if (!isEditable(locked.status)) return false
  const rel = (await releaseView(releaseId, d))!
  await validateRelease(d, rel, { needPlan: via === 'payment' })
  if (via === 'kc') {
    if (locked.kc_refunded_at) throw new HttpError(409, 'refunded', 'This release was refunded. Create a new release to submit again.')
    if (locked.paid_via === 'kc') {
      if (rel.tracks.length !== Number(locked.kc_cost)) throw new HttpError(400, 'validation_error', `The tracklist is locked at ${locked.kc_cost} track${locked.kc_cost === 1 ? '' : 's'} because it was paid for. Restore it, or create a new release.`, { tracks: 'tracks' })
    } else {
      const cost = rel.tracks.length
      await spendKc(d, { userId: locked.owner_id, qty: cost, reason: 'spend', idemKey: `release:${releaseId}:spend`, releaseId, actorId, memo: `${rel.title} (${cost} track${cost === 1 ? '' : 's'})` })
      await d.q(`UPDATE releases SET kc_cost=$2 WHERE id=$1`, [releaseId, cost])
    }
  }
  await d.q(`UPDATE releases SET status='in_review', submitted_at=now(), paid_via=$2, payment_id=COALESCE($3, payment_id), staff_note=NULL WHERE id=$1`, [releaseId, via, paymentId])
  await addEvent(d, releaseId, actorId, 'submitted', via === 'kc' ? 'Paid with KC; submitted for review.' : via === 'credit' ? 'Submitted using a membership credit.' : 'Payment confirmed; submitted for review.')
  await notify(locked.owner_id, 'Release submitted', `${locked.title} is now in review.`, releaseId, d)
  return true
}
