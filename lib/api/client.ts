import { z } from 'zod'
import { apiErrorSchema, bankAccountSchema, ledgerSchema, listSchema, meSchema, notificationSchema, okSchema, payoutSchema, planSchema, releaseSchema, requestSchemas, responseSchemas, storeSchema, ticketSchema, trackSchema, userSchema, type BankAccount, type LedgerEntry, type Notification, type Payout, type Plan, type Release, type Store, type Ticket, type User } from './schemas'

const STORAGE_KEY = 'kally-wrld-demo:v1'
const now = () => new Date().toISOString()
const uid = () => crypto.randomUUID()
const demoCode = '123456'
const plansSeed: Plan[] = [
  { id: 'plan-single', name: 'Single', price_kobo: 250000, entitlements: { release_type: 'single', tracks_max: 3 }, popular: false, active: true },
  { id: 'plan-ep', name: 'EP', price_kobo: 700000, entitlements: { release_type: 'ep', tracks_max: 6 }, popular: false, active: true },
  { id: 'plan-album', name: 'Album', price_kobo: 1500000, entitlements: { release_type: 'album', tracks_min: 7 }, popular: false, active: true },
  { id: 'plan-yearly', name: 'Yearly Membership', price_kobo: 2000000, entitlements: { membership_days: 365, release_credits: 3 }, popular: true, active: true },
]
const storesSeed: Store[] = ['Spotify', 'Apple Music', 'Audiomack', 'Boomplay', 'YouTube Music', 'Deezer', 'Tidal', 'Amazon Music', 'Shazam'].map((name, i) => ({ id: `store-${i + 1}`, name, active: true }))
const peopleSeed: User[] = [
  { id: '10000000-0000-4000-8000-000000000001', username: 'artistdemo', email: 'artist@kally.world', display_name: 'Artist Demo', role: 'artist', status: 'active', onboarded: true, plan: null, credits: 0 },
  { id: '10000000-0000-4000-8000-000000000002', username: 'labeldemo', email: 'label@kally.world', display_name: 'Label Demo', role: 'label', status: 'active', onboarded: true, plan: null, credits: 0 },
  { id: '10000000-0000-4000-8000-000000000003', username: 'staffdemo', email: 'staff@kally.world', display_name: 'Staff Demo', role: 'staff', status: 'active', onboarded: true, plan: null, credits: 0 },
  { id: '10000000-0000-4000-8000-000000000004', username: 'admindemo', email: 'admin@kally.world', display_name: 'Admin Demo', role: 'admin', status: 'active', onboarded: true, plan: null, credits: 0 },
]

type Payment = { id: string; reference: string; user_id: string; release_id: string | null; plan_id: string | null; amount_kobo: number; status: 'pending' | 'success' | 'failed'; created_at?: string }
type ArtistDspProfile = { id: string; artist_id: string; provider: string; profile_url: string; profile_name: string; created_by: string; created_at: string; updated_at: string }
type State = {
  version: 1; users: User[]; currentUserId: string; plans: Plan[]; stores: Store[]; releases: Release[]; ledger: LedgerEntry[]; payouts: Payout[]; notifications: Notification[]; bankAccounts: BankAccount[]; tickets: Ticket[]; payments: Payment[]; settings: Record<string, string | number | boolean>; fx: { rate: number; effective_at: string }; pendingOtp: string | null; pendingSignup: { email: string; username: string } | null; roster: { id: string; label_id: string; artist_id: string; status: 'pending' | 'accepted' }[]; audit: { id: string; actor: string; action: string; target: string; created_at: string }[]; statementImports: { id: string; filename: string; rows: number; matched: number; created_at: string; reversed?: boolean }[]; dspProfiles: ArtistDspProfile[]
}
function freshState(): State {
  return { version: 1, users: structuredClone(peopleSeed), currentUserId: peopleSeed[0].id, plans: structuredClone(plansSeed), stores: structuredClone(storesSeed), releases: [], ledger: [], payouts: [], notifications: [], bankAccounts: [], tickets: [], payments: [], settings: { lead_time_days: 7, max_audio_mb: 200, min_payout_cents: 500, beta_invite_limit: 10, maintenance: false }, fx: { rate: 150000, effective_at: now() }, pendingOtp: null, pendingSignup: null, roster: [], audit: [], statementImports: [], dspProfiles: [] }
}
let memoryState: State | null = null
const audioPreviewUrls = new Map<string, string>()
const artworkPreviews = new Map<string, { url: string; width: number; height: number; type: string }>()

function replacePreviewUrl(previous: string | undefined, file: File) {
  if (previous) URL.revokeObjectURL(previous)
  return URL.createObjectURL(file)
}

export function setAudioPreview(trackId: string, file: File) {
  audioPreviewUrls.set(trackId, replacePreviewUrl(audioPreviewUrls.get(trackId), file))
}

export function getAudioPreviewUrl(trackId: string) {
  return audioPreviewUrls.get(trackId) ?? null
}

export function clearAudioPreview(trackId: string) {
  const url = audioPreviewUrls.get(trackId)
  if (url) URL.revokeObjectURL(url)
  audioPreviewUrls.delete(trackId)
}

export function setArtworkPreview(releaseId: string, url: string, width: number, height: number, type: string) {
  const previous = artworkPreviews.get(releaseId)?.url
  if (previous && previous !== url) URL.revokeObjectURL(previous)
  artworkPreviews.set(releaseId, { url, width, height, type })
}

export function getArtworkPreview(releaseId: string) {
  return artworkPreviews.get(releaseId) ?? null
}

function clearMediaPreviews() {
  audioPreviewUrls.forEach((url) => URL.revokeObjectURL(url))
  artworkPreviews.forEach(({ url }) => URL.revokeObjectURL(url))
  audioPreviewUrls.clear()
  artworkPreviews.clear()
}

function readState(): State {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) { const initial = memoryState ?? freshState(); writeState(initial); return initial }
    const parsed = JSON.parse(raw) as State
    if (parsed.version !== 1 || !Array.isArray(parsed.users)) return freshState()
    memoryState = parsed
    return parsed
  } catch { return memoryState ?? freshState() }
}
function writeState(state: State) {
  memoryState = state
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch { /* in-memory fallback remains available */ }
}
function fail(status: number, code: string, message: string, fields?: Record<string, string>): never {
  throw Object.assign(new Error(message), { status, payload: { error: { code, message, fields } } })
}
function actor(state: State) { return state.users.find((user) => user.id === state.currentUserId) ?? state.users[0] }
function notify(state: State, userId: string, title: string, body: string, resourceId?: string) { state.notifications.unshift({ id: uid(), user_id: userId, title, body, resource_id: resourceId ?? null, read_at: null, created_at: now() }) }
function audit(state: State, action: string, target: string) { state.audit.unshift({ id: uid(), actor: actor(state).username, action, target, created_at: now() }) }
function addEvent(release: Release, kind: string, note: string) { release.events.unshift({ id: uid(), actor: actor(readState()).username, kind, note, created_at: now() }) }
function requireRole(state: State, roles: User['role'][]) { if (!roles.includes(actor(state).role)) fail(403, 'forbidden', 'Your demo role cannot perform this action.') }
function validateReleaseSubmission(release: Release, state: State) {
  if (release.status !== 'draft') fail(400, 'invalid_status', 'Only a draft can be submitted.')
  if (!release.title.trim() || !release.primary_artists.length) fail(400, 'validation_error', 'Add a release title and primary artist.', { title: 'details' })
  if (!release.release_date) fail(400, 'validation_error', 'Choose a release date.', { release_date: 'details' })
  const earliest = new Date(); earliest.setHours(0, 0, 0, 0); earliest.setDate(earliest.getDate() + Number(state.settings.lead_time_days))
  if (new Date(`${release.release_date}T00:00:00`) < earliest) fail(400, 'validation_error', `Choose a date at least ${state.settings.lead_time_days} days from today.`, { release_date: 'details' })
  const count = release.tracks.length; const validCount = release.type === 'single' ? count >= 1 && count <= 3 : release.type === 'ep' ? count >= 4 && count <= 6 : count >= 7
  if (!validCount) fail(400, 'validation_error', `The ${release.type} track count is not valid.`, { tracks: 'tracks' })
  if (!release.artwork_name || release.artwork_valid !== true) fail(400, 'validation_error', 'Artwork must be verified as a 3000 × 3000 JPG or PNG.', { artwork: 'artwork' })
  if (!release.rights_accepted) fail(400, 'validation_error', 'Confirm that you control the rights to this release.', { rights: 'review' })
  if (!release.stores.length) fail(400, 'validation_error', 'Select at least one store.', { stores: 'distribution' })
  for (const track of release.tracks) {
    if (!track.audio_name || !/\.(wav|flac)$/i.test(track.audio_name) || !track.audio_size || track.audio_size > Number(state.settings.max_audio_mb) * 1024 * 1024) fail(400, 'validation_error', `${track.title} needs a valid WAV or FLAC upload within the size limit.`, { tracks: 'tracks' })
    if (track.splits.reduce((sum, split) => sum + split.bps, 0) !== 10000) fail(400, 'validation_error', `Splits for ${track.title} must total exactly 100.00%.`, { splits: 'splits' })
  }
  const plan = state.plans.find((entry) => entry.id === release.plan_id && entry.active)
  if (!plan || plan.entitlements.release_type !== release.type) fail(400, 'validation_error', 'Choose an active plan that matches this release format.', { plan_id: 'plan' })
  return plan
}
function amountUsd(cents: number) { return (cents / 100).toFixed(2) }
function csvCell(value: unknown) { const text = String(value ?? ''); const safe = ['=', '+', '-', '@', '\t', '\r'].some((prefix) => text.startsWith(prefix)) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"` }
function allocate(amount: number, weights: number[]) {
  const total = weights.reduce((a, b) => a + b, 0)
  if (!weights.length || total === 0) return []
  const values = weights.map((weight) => Math.floor(amount * weight / total))
  let remaining = amount - values.reduce((a, b) => a + b, 0)
  const order = weights.map((weight, index) => ({ weight, index })).sort((a, b) => b.weight - a.weight || a.index - b.index)
  for (let i = 0; i < remaining; i++) values[order[i % order.length].index] += 1
  return values
}

async function mockSend(path: string, method: string, body?: unknown): Promise<unknown> {
  const state = readState()
  const input = (body ?? {}) as Record<string, unknown>
  const user = actor(state)
  const route = path.split('?')[0]
  const releaseMatch = route.match(/^\/api\/releases\/([^/]+)(?:\/(.+))?$/)
  const payoutMatch = route.replace('/api/admin/payouts/', '/api/payouts/').match(/^\/api\/payouts\/([^/]+)(?:\/(.+))?$/)
  const parts = route.split('/').filter(Boolean)
  if (route === '/api/demo/reset' && method === 'POST') { writeState(freshState()); return { ok: true } }
  if (route.startsWith('/api/demo/session/') && method === 'POST') {
    const role = parts.at(-1) as User['role']
    const next = state.users.find((entry) => entry.role === role)
    if (!next) fail(404, 'not_found', 'Demo account not found.')
    state.currentUserId = next.id; writeState(state); return { user: next }
  }
  if (route === '/api/me' && method === 'GET') return { user: state.users.find((entry) => entry.id === state.currentUserId) ?? null }
  if (route === '/api/plans' && method === 'GET') return { items: state.plans.filter((plan) => plan.active) }
  if (route === '/api/admin/pricing-analytics' && method === 'GET') {
    requireRole(state, ['admin'])
    const successful = state.payments.filter((payment) => payment.status === 'success')
    const nowAt = Date.now(), monthStarts = Array.from({ length: 12 }, (_, index) => { const date = new Date(); date.setDate(1); date.setHours(0, 0, 0, 0); date.setMonth(date.getMonth() - (11 - index)); return date })
    const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    const monthly = monthStarts.map((start) => {
      const next = new Date(start); next.setMonth(next.getMonth() + 1)
      const payments = successful.filter((payment) => payment.created_at && new Date(payment.created_at) >= start && new Date(payment.created_at) < next)
      return { month: monthKey(start), release_kobo: String(payments.filter((payment) => payment.release_id).reduce((sum, payment) => sum + payment.amount_kobo, 0)), membership_kobo: String(payments.filter((payment) => !payment.release_id).reduce((sum, payment) => sum + payment.amount_kobo, 0)), payments: payments.length }
    })
    const sumSince = (days: number, beforeDays = 0) => successful.filter((payment) => { const age = (nowAt - new Date(payment.created_at ?? 0).getTime()) / 86400000; return age >= beforeDays && age < days }).reduce((sum, payment) => sum + payment.amount_kobo, 0)
    return {
      totals: { collected_kobo: String(successful.reduce((sum, payment) => sum + payment.amount_kobo, 0)), successful_payments: successful.length, unique_payers: new Set(successful.map((payment) => payment.user_id)).size, last_30_days_kobo: String(sumSince(30)), previous_30_days_kobo: String(sumSince(60, 30)) },
      monthly,
      plans: state.plans.map((plan) => { const payments = successful.filter((payment) => payment.plan_id === plan.id); return { id: plan.id, name: plan.name, active: plan.active, current_price_kobo: String(plan.price_kobo), successful_payments: payments.length, collected_kobo: String(payments.reduce((sum, payment) => sum + payment.amount_kobo, 0)), discounts_kobo: '0' } }),
      data_through: now(),
    }
  }
  if (route === '/api/stores' && method === 'GET') return { items: state.stores.filter((store) => store.active) }
  if (route === '/api/username/check' || route.startsWith('/api/username/check/')) {
    const name = decodeURIComponent(parts.at(-1) ?? '').toLowerCase()
    return { available: /^[a-z][a-z0-9_]{1,18}[a-z0-9]$/.test(name) && !name.includes('__') && !state.users.some((entry) => entry.username.toLowerCase() === name) }
  }
  if (route === '/api/auth/signup' && method === 'POST') {
    const parsed = requestSchemas.signup.safeParse(input); if (!parsed.success) fail(400, 'validation_error', 'Check your email, username, and password.')
    if (state.users.some((entry) => entry.username.toLowerCase() === parsed.data.username.toLowerCase())) fail(409, 'username_taken', 'That username is already taken.')
    if (state.users.some((entry) => entry.email.toLowerCase() === parsed.data.email.toLowerCase())) fail(409, 'email_taken', 'An account already uses that email.')
    state.pendingOtp = parsed.data.email.toLowerCase(); state.pendingSignup = { email: parsed.data.email, username: parsed.data.username }; writeState(state)
    return { message: 'A demo verification code is ready.', demo_code: demoCode }
  }
  if (route === '/api/auth/verification/resend' && method === 'POST') { state.pendingOtp = String(input.email ?? '').toLowerCase(); writeState(state); return { message: 'A demo verification code is ready.', demo_code: demoCode } }
  if (route === '/api/auth/login' && method === 'POST') {
    const identifier = String(input.identifier ?? '').toLowerCase(), password = String(input.password ?? '')
    if (!password) fail(400, 'validation_error', 'Enter your password.')
    const found = state.users.find((entry) => entry.email.toLowerCase() === identifier || entry.username.toLowerCase() === identifier)
    if (!found) fail(401, 'invalid_credentials', 'Email, username, or password is incorrect.')
    if (found.status === 'suspended') fail(403, 'suspended', 'This account is suspended. Contact Kally support.')
    state.currentUserId = found.id; writeState(state); return { user: found, onboarded: found.onboarded }
  }
  if (route === '/api/auth/verify-email' && method === 'POST') {
    const email = String(input.email ?? '').toLowerCase()
    if (input.code !== demoCode || state.pendingOtp !== email || !state.pendingSignup || state.pendingSignup.email.toLowerCase() !== email) fail(401, 'bad_code', 'That code is incorrect or expired.')
    const pending = state.pendingSignup
    const found: User = { id: uid(), username: pending.username, email: pending.email.toLowerCase(), display_name: null, role: 'artist', status: 'active', onboarded: false, plan: null, credits: 0, workspace: null }
    state.users.push(found); state.currentUserId = found.id; state.pendingOtp = null; state.pendingSignup = null; writeState(state)
    return { user: found, onboarded: found.onboarded }
  }
  if (route === '/api/auth/password-reset/start' && method === 'POST') { state.pendingOtp = String(input.email ?? '').toLowerCase(); writeState(state); return { message: 'Demo reset code ready.', demo_code: demoCode } }
  if (route === '/api/auth/password-reset/complete' && method === 'POST') {
    const email = String(input.email ?? '').toLowerCase()
    if (input.code !== demoCode || state.pendingOtp !== email) fail(401, 'bad_code', 'That code is incorrect or expired.')
    const found = state.users.find((entry) => entry.email.toLowerCase() === email)
    if (!found) fail(401, 'bad_code', 'That code is incorrect or expired.')
    state.currentUserId = found.id; state.pendingOtp = null; writeState(state); return { user: found, onboarded: found.onboarded }
  }
  if (route === '/api/auth/password/change' && method === 'POST') return { ok: true }
  if ((route === '/api/auth/logout' || route === '/api/auth/logout-all') && method === 'POST') { state.currentUserId = ''; writeState(state); return { ok: true } }
  if (route === '/api/workspaces' && method === 'POST') {
    if (user.onboarded) fail(409, 'already_onboarded', 'Your workspace is already set up.')
    const name = String(input.name ?? '').trim().slice(0, 80); if (name.length < 2) fail(400, 'validation_error', 'Workspace name must be 2–80 characters.')
    user.workspace = user.workspace ? { ...user.workspace, name: user.workspace.account_type ? user.workspace.name : name } : { id: uid(), name, account_type: null }
    writeState(state); return { workspace: user.workspace }
  }
  if (route === '/api/onboarding' && method === 'POST') {
    if (user.onboarded || !user.workspace) fail(409, 'workspace_required', 'Create your workspace before choosing an account type.')
    user.display_name = String(input.display_name ?? user.workspace.name).slice(0, 80); user.role = input.account_type === 'label' ? 'label' : 'artist'; user.workspace = { ...user.workspace, account_type: user.role }; user.onboarded = true; writeState(state); return { user }
  }
  if (route === '/api/settings' && method === 'GET') return { ...state.settings, beta_invite_limit: Number(state.settings.beta_invite_limit ?? 10), fx_rate: state.fx.rate, fx_effective_at: state.fx.effective_at }
  if (route === '/api/health' && method === 'GET') return { ok: true, mode: 'demo' }
  if (route === '/api/music/search' && method === 'GET') {
    const url = new URL(path, 'https://kally.local'); const targetId = url.searchParams.get('release_id'); const term = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const target = state.releases.find((release) => release.id === targetId && release.owner_id === user.id)
    if (!target) fail(404, 'not_found', 'Release not found.')
    if (target.status !== 'draft' && target.status !== 'needs_changes') fail(409, 'invalid_status', 'This release cannot be edited.')
    const items = term.length < 2 ? [] : state.releases.filter((release) => release.owner_id === user.id && release.id !== target.id && ['draft', 'needs_changes'].includes(release.status)).flatMap((release) => release.tracks.map((track) => ({ id: track.id, title: track.title, release_id: release.id, release_title: release.title, release_type: release.type, position: track.position, audio_name: track.audio_name ?? '' }))).filter((track) => `${track.title} ${track.audio_name} ${track.release_title}`.toLowerCase().includes(term)).slice(0, 30)
    return { items }
  }
  if (route === '/api/releases' && method === 'GET') return { items: state.releases.filter((release) => ['staff', 'admin'].includes(user.role) || release.owner_id === user.id) }
  if (route === '/api/releases' && method === 'POST') {
    requireRole(state, ['artist', 'label'])
    const parsed = requestSchemas.createRelease.safeParse(input); if (!parsed.success) fail(400, 'validation_error', 'Add a release type and title.')
    const release: Release = { id: uid(), owner_id: user.id, type: parsed.data.type, title: parsed.data.title, status: 'draft', plan_id: parsed.data.plan_id ?? null, payment_id: null, created_at: now(), submitted_at: null, release_date: null, original_release_date: null, primary_artists: [user.display_name ?? user.username], featured_artists: [], version: null, genre: null, subgenre: null, language: 'English', label_name: null, p_line: null, c_line: null, explicit: false, territories: ['worldwide'], artwork_name: null, artwork_valid: false, rights_accepted: false, upc: null, tracks: [], stores: [], events: [], staff_note: null }
    state.releases.unshift(release); addEvent(release, 'draft_created', 'Draft created.'); writeState(state); return { release }
  }
  if (releaseMatch && releaseMatch[2] === 'tracks/import' && method === 'POST') {
    const destination = state.releases.find((entry) => entry.id === releaseMatch[1] && entry.owner_id === user.id)
    const source = state.releases.find((entry) => entry.tracks.some((track) => track.id === input.track_id && entry.owner_id === user.id))
    if (!destination || !source) fail(404, 'not_found', 'Track not found.')
    if (![destination.status, source.status].every((status) => status === 'draft' || status === 'needs_changes')) fail(409, 'invalid_status', 'Only editable drafts can exchange tracks.')
    if (destination.id === source.id) fail(409, 'already_in_release', 'That track is already in this release.')
    const index = source.tracks.findIndex((track) => track.id === input.track_id); const [track] = source.tracks.splice(index, 1)
    track.release_id = destination.id; track.position = destination.tracks.length + 1; destination.tracks.push(track)
    source.tracks.forEach((item, i) => { item.position = i + 1 })
    writeState(state); return { track_id: track.id, release: destination }
  }
  if (releaseMatch && method === 'GET' && !releaseMatch[2]) { const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release) fail(404, 'not_found', 'Release not found.'); if (!['staff', 'admin'].includes(user.role) && release.owner_id !== user.id) fail(403, 'forbidden', 'You cannot view this release.'); return { release } }
  if (releaseMatch && releaseMatch[2] === 'timeline' && method === 'GET') { const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release) fail(404, 'not_found', 'Release not found.'); return { items: release.events } }
  if (releaseMatch && method === 'PATCH' && !releaseMatch[2]) {
    const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release) fail(404, 'not_found', 'Release not found.'); if (release.owner_id !== user.id || release.status !== 'draft') fail(403, 'forbidden', 'Only your draft can be edited.')
    Object.assign(release, input); writeState(state); return { release }
  }
  if (releaseMatch && method === 'DELETE' && !releaseMatch[2]) { const index = state.releases.findIndex((entry) => entry.id === releaseMatch[1] && entry.owner_id === user.id && ['draft', 'needs_changes'].includes(entry.status) && !entry.payment_id); if (index < 0) fail(404, 'not_found', 'We could not find an unpaid draft you own.'); state.releases.splice(index, 1); writeState(state); return { ok: true } }
  if (releaseMatch && releaseMatch[2] === 'tracks' && method === 'POST') {
    const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release || release.owner_id !== user.id) fail(404, 'not_found', 'Draft not found.')
    const fileName = String(input.audio_name ?? input.filename ?? 'demo-track.wav'); const size = Number(input.audio_size ?? input.size ?? 1)
    if (!/\.(wav|flac)$/i.test(fileName)) fail(400, 'invalid_audio', 'Audio must be WAV or FLAC.')
    if (size > Number(state.settings.max_audio_mb) * 1024 * 1024) fail(400, 'file_too_large', 'Audio is over the current upload limit.')
    const track = { id: uid(), release_id: release.id, position: release.tracks.length + 1, title: String(input.title ?? fileName.replace(/\.[^.]+$/, '')), isrc: input.isrc ? String(input.isrc) : null, audio_name: fileName, audio_size: size, splits: [{ id: uid(), holder_user_id: user.id, invitee_email: null, bps: 10000, status: 'accepted' as const }], explicit: Boolean(input.explicit), lyrics: '', contributors: [], instrumental: false, preview_start: 0 }
    release.tracks.push(track); writeState(state); return { track }
  }
  const trackMatch = route.match(/^\/api\/tracks\/([^/]+)(?:\/(splits))?$/)
  if (trackMatch) {
    const release = state.releases.find((entry) => entry.tracks.some((track) => track.id === trackMatch[1]))
    const track = release?.tracks.find((entry) => entry.id === trackMatch[1])
    if (!release || !track) fail(404, 'not_found', 'Track not found.')
    if (!['staff', 'admin'].includes(user.role) && release.owner_id !== user.id) fail(403, 'forbidden', 'You cannot change this track.')
    if (trackMatch[2] === 'splits' && method === 'GET') return { items: track.splits }
    if (trackMatch[2] === 'splits' && method === 'PUT') {
      const splits = Array.isArray(input.splits) ? input.splits as { invitee?: string; bps: number }[] : []
      if (splits.reduce((sum, split) => sum + split.bps, 0) !== 10000) fail(400, 'invalid_splits', 'Track splits must add up to exactly 100%.')
      track.splits = splits.map((split) => { const holder = state.users.find((entry) => entry.email === split.invitee || entry.username === split.invitee); const splitId = uid(); if (holder && holder.id !== release.owner_id) notify(state, holder.id, 'Split invitation', `You were invited to ${split.bps / 100}% of ${track.title}.`, splitId); return { id: splitId, holder_user_id: holder?.id ?? null, invitee_email: holder ? null : split.invitee ?? null, bps: split.bps, status: holder?.id === release.owner_id ? 'accepted' as const : 'pending' as const } })
      addEvent(release, 'split_invited', `Updated splits for ${track.title}.`); writeState(state); return { items: track.splits }
    }
    if (method === 'PATCH') { const parsed = requestSchemas.trackUpdate.safeParse(input); if (!parsed.success) fail(400, 'validation_error', 'Track details are invalid.'); Object.assign(track, parsed.data); if (typeof parsed.data.position === 'number') release.tracks.sort((a, b) => a.position - b.position); writeState(state); return { track } }
    if (method === 'DELETE') { release.tracks = release.tracks.filter((entry) => entry.id !== track.id).map((entry, index) => ({ ...entry, position: index + 1 })); writeState(state); return { ok: true } }
  }
  if (route === '/api/uploads/presign' && method === 'POST') return { url: `memory://${uid()}`, fileId: uid() }
  if (route.startsWith('/api/uploads/') && route.endsWith('/complete') && method === 'POST') return { file: { id: parts.at(-2), status: 'complete' } }
  if (route.startsWith('/api/splits/') && route.endsWith('/accept') && method === 'POST') {
    const splitId = parts.at(-2); const release = state.releases.find((entry) => entry.tracks.some((track) => track.splits.some((split) => split.id === splitId)))
    const split = release?.tracks.flatMap((track) => track.splits).find((entry) => entry.id === splitId)
    if (!split) fail(404, 'not_found', 'Split invitation not found.')
    if (split.status === 'accepted') return { ok: true }
    if ((split.holder_user_id && split.holder_user_id !== user.id) || (split.invitee_email && split.invitee_email !== user.email)) fail(403, 'forbidden', 'This invitation belongs to another account.')
    split.status = 'accepted'; split.holder_user_id = user.id; split.invitee_email = null; notify(state, release!.owner_id, 'Split accepted', `${user.username} accepted a split invitation.`); addEvent(release!, 'split_accepted', `${user.username} accepted a split invitation.`); writeState(state); return { ok: true }
  }
  if (releaseMatch && releaseMatch[2] === 'submit' && method === 'POST') {
    const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release || release.owner_id !== user.id) fail(404, 'not_found', 'Draft not found.')
    if (release.status === 'in_review') return { release }
    if (release.payment_id && state.payments.some((pay) => pay.id === release.payment_id && pay.status === 'success')) { validateReleaseSubmission(release, state); release.status = 'in_review'; release.submitted_at = now(); addEvent(release, 'submitted', 'Submitted for review.'); notify(state, release.owner_id, 'Release submitted', `${release.title} is in review.`); writeState(state); return { release } }
    fail(402, 'payment_required', 'Complete payment before submitting this release.')
  }
  if (releaseMatch && releaseMatch[2] === 'takedown' && method === 'POST') { const release = state.releases.find((entry) => entry.id === releaseMatch[1]); if (!release || release.owner_id !== user.id) fail(404, 'not_found', 'Release not found.'); release.status = 'takedown_requested'; addEvent(release, 'takedown_requested', 'Takedown requested by artist.'); writeState(state); return { release } }
  if (route === '/api/checkout' && method === 'POST') {
    const parsed = requestSchemas.payment.safeParse(input); if (!parsed.success) fail(400, 'validation_error', 'Choose a release or plan.')
    const release = parsed.data.releaseId ? state.releases.find((entry) => entry.id === parsed.data.releaseId && entry.owner_id === user.id) : undefined
    if (parsed.data.releaseId && !release) fail(404, 'not_found', 'Release not found.')
    const plan = release ? validateReleaseSubmission(release, state) : state.plans.find((entry) => entry.id === parsed.data.planId && entry.active)
    if (!plan) fail(404, 'not_found', 'Plan not found.')
    const payment: Payment = { id: uid(), reference: `KW-${uid().slice(0, 8).toUpperCase()}`, user_id: user.id, release_id: release?.id ?? null, plan_id: plan.id, amount_kobo: plan.price_kobo, status: 'pending', created_at: now() }
    state.payments.unshift(payment); if (release) release.payment_id = payment.id; writeState(state); return { authorizationUrl: `/mock/paystack/${payment.reference}`, reference: payment.reference, amount_kobo: payment.amount_kobo }
  }
  if (route === '/api/billing' && method === 'GET') return { plan: user.plan, credits: user.credits, entitlements: state.plans.find((entry) => entry.name === user.plan)?.entitlements ?? {} }
  if (route === '/api/invoices' && method === 'GET') return { items: state.payments.filter((payment) => payment.user_id === user.id).map((payment) => ({ id: payment.id, reference: payment.reference, amount_kobo: payment.amount_kobo, status: payment.status, created_at: now() })) }
  if (route === '/api/billing/verify' && method === 'GET') { const reference = new URLSearchParams(path.split('?')[1] ?? '').get('reference'); const payment = state.payments.find((entry) => entry.reference === reference && entry.user_id === user.id); if (!payment) fail(404, 'not_found', 'Payment reference not found.'); return { status: payment.status, amount_kobo: payment.amount_kobo, reference: payment.reference } }
  if (route === '/api/billing/use-credit' && method === 'POST') { const release = state.releases.find((entry) => entry.id === input.releaseId && entry.owner_id === user.id); if (!release) fail(404, 'not_found', 'Release not found.'); if (user.credits < 1) fail(400, 'no_credits', 'There are no release credits available.'); validateReleaseSubmission(release, state); user.credits -= 1; release.status = 'in_review'; release.submitted_at = now(); release.payment_id = `credit-${uid()}`; addEvent(release, 'membership_credit_used', 'Yearly membership credit applied.'); notify(state, user.id, 'Release submitted', `${release.title} is now in review.`); writeState(state); return { release, credits: user.credits } }
  if (route.startsWith('/api/mock/paystack/') && method === 'GET') { const payment = state.payments.find((entry) => entry.reference === parts.at(-1)); if (!payment) fail(404, 'not_found', 'Payment reference not found.'); return { payment, plan: state.plans.find((entry) => entry.id === payment.plan_id) ?? null } }
  if (route.startsWith('/api/mock/paystack/') && method === 'POST') {
    const reference = parts.at(-1); const payment = state.payments.find((entry) => entry.reference === reference); if (!payment) fail(404, 'not_found', 'Payment reference not found.')
    if (input.action === 'success' && payment.status !== 'success') {
      const release = state.releases.find((entry) => entry.id === payment.release_id); if (release) validateReleaseSubmission(release, state)
      payment.status = 'success'
      if (release) { release.status = 'in_review'; release.submitted_at = now(); addEvent(release, 'payment_success', 'Mock Paystack payment completed; sent for review.'); notify(state, release.owner_id, 'Payment confirmed', `${release.title} is now in review.`) }
      const membership = state.plans.find((entry) => entry.id === payment.plan_id)
      if (membership?.name === 'Yearly Membership') { const member = state.users.find((entry) => entry.id === payment.user_id); if (member) { member.credits += Number(membership.entitlements.release_credits ?? 0); member.plan = 'Yearly Membership' } }
    }
    if (input.action === 'fail') payment.status = 'failed'
    writeState(state); return { payment }
  }
  if (route === '/api/overview' && method === 'GET') {
    const releases = state.releases.filter((entry) => ['staff', 'admin'].includes(user.role) || entry.owner_id === user.id)
    const ledger = state.ledger.filter((entry) => entry.user_id === user.id)
    return { live: releases.filter((entry) => entry.status === 'live').length, in_review: releases.filter((entry) => entry.status === 'in_review').length, drafts: releases.filter((entry) => entry.status === 'draft').length, balance_cents: ledger.reduce((sum, item) => sum + item.amount_cents, 0), recent_cents: ledger.filter((entry) => new Date(entry.created_at) > new Date(Date.now() - 30 * 86400000)).reduce((sum, entry) => sum + entry.amount_cents, 0), needs_attention: releases.filter((entry) => ['needs_changes', 'rejected'].includes(entry.status)).length }
  }
  if (route === '/api/royalties/summary' && method === 'GET') { const entries = state.ledger.filter((entry) => entry.user_id === user.id); const balance = entries.reduce((sum, entry) => sum + entry.amount_cents, 0); return { balance_cents: balance, ngn_kobo: Math.round(balance * state.fx.rate / 100), fx_rate: state.fx.rate, fx_effective_at: state.fx.effective_at, monthly: entries } }
  if (route.startsWith('/api/royalties/ledger') && method === 'GET') return { items: state.ledger.filter((entry) => entry.user_id === user.id) }
  if (route === '/api/royalties/export' && method === 'GET') { const rows = state.ledger.filter((entry) => entry.user_id === user.id).map((entry) => [entry.period, entry.store, entry.territory, entry.amount_cents, entry.memo].map(csvCell).join(',')); return { csv: ['period,store,territory,amount_cents,memo', ...rows].join('\n') } }
  if (route === '/api/payouts' && method === 'GET') return { items: state.payouts.filter((entry) => ['staff', 'admin'].includes(user.role) || entry.user_id === user.id) }
  if (route === '/api/payouts' && method === 'POST') {
    const parsed = requestSchemas.payout.safeParse(input); if (!parsed.success) fail(400, 'validation_error', 'Enter a valid payout amount and bank account.')
    const balance = state.ledger.filter((entry) => entry.user_id === user.id).reduce((sum, entry) => sum + entry.amount_cents, 0)
    if (parsed.data.amount_cents < Number(state.settings.min_payout_cents)) fail(400, 'below_minimum', `Minimum payout is ${state.settings.min_payout_cents} cents.`)
    if (parsed.data.amount_cents > balance) fail(400, 'insufficient_balance', 'Payout cannot exceed your available balance.')
    const bank = state.bankAccounts.find((entry) => entry.id === parsed.data.bank_account_id && entry.user_id === user.id); if (!bank) fail(400, 'bank_required', 'Choose a verified bank account.')
    const amount_kobo = Math.round(parsed.data.amount_cents * state.fx.rate / 100)
    const payout: Payout = { id: uid(), user_id: user.id, amount_cents: parsed.data.amount_cents, amount_kobo, bank_name: bank.bank_name, account_last4: bank.account_number.slice(-4), status: 'pending', reference: null, note: null, created_at: now() }
    state.payouts.unshift(payout); state.ledger.unshift({ id: uid(), user_id: user.id, release_id: null, kind: 'payout_hold', amount_cents: -payout.amount_cents, store: null, territory: null, period: null, memo: 'Payout request hold', created_at: now() }); notify(state, user.id, 'Payout requested', 'Your payout is awaiting admin review.'); writeState(state); return { payout }
  }
  if (payoutMatch && method === 'POST') {
    requireRole(state, ['admin']); const payout = state.payouts.find((entry) => entry.id === payoutMatch[1]); if (!payout) fail(404, 'not_found', 'Payout not found.')
    if (payoutMatch[2] === 'approve') payout.status = 'approved'
    if (payoutMatch[2] === 'paid') { payout.status = 'paid'; payout.reference = String(input.reference ?? `DEMO-${Date.now()}`) }
    if (payoutMatch[2] === 'reject') { payout.status = 'rejected'; payout.note = String(input.reason ?? 'Rejected by admin'); state.ledger.unshift({ id: uid(), user_id: payout.user_id, release_id: null, kind: 'payout_reversal', amount_cents: payout.amount_cents, store: null, territory: null, period: null, memo: `Payout reversal: ${payout.note}`, created_at: now() }) }
    audit(state, `payout_${payoutMatch[2]}`, payout.id); notify(state, payout.user_id, 'Payout updated', `Your payout is ${payout.status}.`); writeState(state); return { payout }
  }
  if (route === '/api/banks' && method === 'GET') return { items: [{ code: '044', name: 'Access Bank' }, { code: '058', name: 'GTBank' }, { code: '011', name: 'First Bank' }, { code: '033', name: 'UBA' }, { code: '057', name: 'Zenith Bank' }, { code: '035', name: 'Wema Bank' }, { code: '232', name: 'Sterling Bank' }, { code: '076', name: 'Polaris Bank' }, { code: '050', name: 'Ecobank' }, { code: '999', name: 'Demo Bank' }] }
  if (route === '/api/bank-accounts/resolve' && method === 'POST') return { account_name: 'DEMO ACCOUNT HOLDER', demo: true }
  if (route.startsWith('/api/bank-accounts/') && method === 'DELETE') { const id = parts.at(-1); const index = state.bankAccounts.findIndex((entry) => entry.id === id && entry.user_id === user.id); if (index < 0) fail(404, 'not_found', 'Bank account not found.'); state.bankAccounts.splice(index, 1); writeState(state); return { ok: true } }
  if (route === '/api/bank-accounts' && method === 'GET') return { items: state.bankAccounts.filter((entry) => entry.user_id === user.id) }
  if (route === '/api/bank-accounts' && method === 'POST') { const item = { id: uid(), user_id: user.id, bank_code: String(input.bank_code), bank_name: String(input.bank_name), account_number: String(input.account_number), account_name: String(input.account_name), verified: true }; state.bankAccounts.unshift(item); writeState(state); return { bank_account: item } }
  if (route === '/api/notifications' && method === 'GET') return { items: state.notifications.filter((entry) => entry.user_id === user.id) }
  if (route === '/api/notifications/read' && method === 'POST') { state.notifications.filter((entry) => entry.user_id === user.id && (!input.id || entry.id === input.id)).forEach((entry) => { entry.read_at = now() }); writeState(state); return { ok: true } }
  if (route === '/api/support/tickets' && method === 'GET') return { items: state.tickets.filter((entry) => ['staff', 'admin'].includes(user.role) || entry.user_id === user.id) }
  if (route === '/api/support/tickets' && method === 'POST') { const ticket: Ticket = { id: uid(), user_id: user.id, subject: String(input.subject ?? 'Support request'), status: 'open', messages: [{ id: uid(), author: user.username, body: String(input.message ?? ''), created_at: now() }] }; state.tickets.unshift(ticket); writeState(state); return { ticket } }
  if (route === '/api/profile' && method === 'GET') return { user }
  if (route === '/api/profile' && method === 'PATCH') { user.display_name = String(input.display_name ?? user.display_name ?? user.username); user.bio = String(input.bio ?? user.bio ?? ''); user.links = Array.isArray(input.links) ? input.links.map(String) : user.links ?? []; writeState(state); return { user } }
  if (route === '/api/roster' && method === 'GET') return { items: state.roster.filter((item) => user.role === 'admin' || item.label_id === user.id || item.artist_id === user.id).map((item) => { const artist = state.users.find((entry) => entry.id === item.artist_id); return { ...item, artist_username: artist?.username, artist_display_name: artist?.display_name ?? null } }) }
  if (route === '/api/roster' && method === 'POST') { requireRole(state, ['label']); const invited = state.users.find((entry) => entry.username === input.invitee || entry.email === input.invitee); const item = { id: uid(), label_id: user.id, artist_id: invited?.id ?? String(input.invitee), status: 'pending' as const }; state.roster.unshift(item); writeState(state); return { roster: item } }
  if (route.match(/^\/api\/roster\/[^/]+\/accept$/) && method === 'POST') { requireRole(state, ['artist']); const item = state.roster.find((entry) => entry.id === parts.at(-2) && entry.artist_id === user.id); if (!item) fail(404, 'not_found', 'Invitation not found.'); item.status = 'accepted'; writeState(state); return { roster: item } }
  if (route.startsWith('/api/roster/') && method === 'DELETE') { const index = state.roster.findIndex((item) => item.id === parts.at(-1) && (item.label_id === user.id || item.artist_id === user.id)); if (index < 0) fail(404, 'not_found', 'Roster invitation not found.'); state.roster.splice(index, 1); writeState(state); return { ok: true } }
  if (route === '/api/artist-dsp-profiles' && method === 'GET') {
    const artistId = new URL(path, 'https://kally.local').searchParams.get('artist_id'); const artist = state.users.find((entry) => entry.id === artistId && entry.role === 'artist' && entry.status === 'active' && entry.onboarded)
    const allowed = artist && (user.id === artist.id || ['staff', 'admin'].includes(user.role) || (user.role === 'label' && state.roster.some((entry) => entry.artist_id === artist.id && entry.label_id === user.id && entry.status === 'accepted')))
    if (!allowed) fail(404, 'not_found', 'Artist not found.')
    return { items: (state.dspProfiles ?? []).filter((entry) => entry.artist_id === artistId) }
  }
  if (route === '/api/artist-dsp-profiles' && method === 'PUT') {
    const artist = state.users.find((entry) => entry.id === input.artist_id && entry.role === 'artist' && entry.status === 'active' && entry.onboarded)
    const allowed = artist && (user.id === artist.id || ['staff', 'admin'].includes(user.role) || (user.role === 'label' && state.roster.some((entry) => entry.artist_id === artist.id && entry.label_id === user.id && entry.status === 'accepted')))
    if (!allowed) fail(404, 'not_found', 'Artist not found.')
    const domains: Record<string, string> = { spotify: 'open.spotify.com', apple_music: 'music.apple.com', youtube_music: 'music.youtube.com', deezer: 'deezer.com', tidal: 'tidal.com', amazon_music: 'music.amazon.com', boomplay: 'boomplay.com', audiomack: 'audiomack.com', shazam: 'shazam.com' }
    let host = ''; try { const url = new URL(String(input.profile_url ?? '')); host = url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.hostname : '' } catch {}
    const base = domains[String(input.provider ?? '')]
    if (!base || !(host === base || host.endsWith(`.${base}`))) fail(400, 'validation_error', 'Use a secure profile URL from the selected platform.')
    const profileName = String(input.profile_name ?? '').trim().slice(0, 160); if (!profileName) fail(400, 'validation_error', 'Add the artist name shown on this platform.')
    state.dspProfiles ??= []
    const existing = state.dspProfiles.find((entry) => entry.artist_id === artist!.id && entry.provider === input.provider)
    const profile: ArtistDspProfile = existing ? Object.assign(existing, { profile_url: String(input.profile_url), profile_name: profileName, updated_at: now() }) : { id: uid(), artist_id: artist!.id, provider: String(input.provider), profile_url: String(input.profile_url), profile_name: profileName, created_by: user.id, created_at: now(), updated_at: now() }
    if (!existing) state.dspProfiles.unshift(profile)
    writeState(state); return { profile }
  }
  if (route.match(/^\/api\/artist-dsp-profiles\/[^/]+$/) && method === 'DELETE') {
    state.dspProfiles ??= []; const index = state.dspProfiles.findIndex((entry) => entry.id === parts.at(-1)); const profile = state.dspProfiles[index]
    const artist = profile && state.users.find((entry) => entry.id === profile.artist_id && entry.role === 'artist')
    const allowed = artist && (user.id === artist.id || ['staff', 'admin'].includes(user.role) || (user.role === 'label' && state.roster.some((entry) => entry.artist_id === artist.id && entry.label_id === user.id && entry.status === 'accepted')))
    if (!allowed || index < 0) fail(404, 'not_found', 'Artist profile not found.')
    state.dspProfiles.splice(index, 1); writeState(state); return { ok: true }
  }
  if (route === '/api/splits/accept' && method === 'POST') { const release = state.releases.find((entry) => entry.tracks.some((track) => track.splits.some((split) => split.id === input.id))); if (!release) fail(404, 'not_found', 'Split invitation not found.'); const split = release.tracks.flatMap((track) => track.splits).find((entry) => entry.id === input.id); if (split) split.status = 'accepted'; writeState(state); return { ok: true } }
  if (route === '/api/staff/queue' && method === 'GET') { requireRole(state, ['staff', 'admin']); return { items: state.releases.filter((entry) => ['in_review', 'takedown_requested'].includes(entry.status)).sort((a, b) => (a.submitted_at ?? '').localeCompare(b.submitted_at ?? '')) } }
  if (route.startsWith('/api/staff/releases/') && method === 'PATCH') {
    requireRole(state, ['staff', 'admin']); const id = route.split('/')[4]; const release = state.releases.find((entry) => entry.id === id); if (!release) fail(404, 'not_found', 'Release not found.')
    if (typeof input.upc === 'string') release.upc = input.upc.trim() || null
    if (Array.isArray(input.isrcs)) { const isrcs = input.isrcs as unknown[]; release.tracks.forEach((track, index) => { const isrc = String(isrcs[index] ?? '').trim(); track.isrc = isrc || null }) }
    addEvent(release, 'identifiers_updated', `UPC and track identifiers updated by ${user.username}.`); writeState(state); return { release }
  }
  if (route.startsWith('/api/staff/releases/') && method === 'POST') {
    requireRole(state, ['staff', 'admin']); const match = route.match(/^\/api\/staff\/releases\/([^/]+)\/(.+)$/); const release = state.releases.find((entry) => entry.id === match?.[1]); if (!release) fail(404, 'not_found', 'Release not found.')
    const action = match?.[2] ?? ''
    if (action === 'claim') addEvent(release, 'claimed', `Claimed by ${user.username}.`)
    const storeAction = action.match(/^stores\/([^/]+)\/(delivered|live|failed)$/)
    if (storeAction) { const store = release.stores.find((entry) => entry.id === storeAction[1]); if (!store) fail(404, 'not_found', 'Store not found.'); if (storeAction[2] === 'delivered') { store.status = 'delivered'; store.url = String(input.url ?? '') } if (storeAction[2] === 'live') store.status = 'live'; if (storeAction[2] === 'failed') { store.status = 'failed'; store.reason = String(input.reason ?? '') } release.status = release.stores.every((entry) => entry.status === 'live') ? 'live' : release.stores.some((entry) => entry.status === 'delivered' || entry.status === 'live') ? 'distributing' : release.stores.some((entry) => entry.status === 'failed') ? 'needs_changes' : 'approved' }
    if (action === 'approve') { if (typeof input.upc === 'string') release.upc = input.upc.trim(); if (Array.isArray(input.isrcs)) { const isrcs = input.isrcs as unknown[]; release.tracks.forEach((track, index) => { track.isrc = String(isrcs[index] ?? '').trim() || null }) }; if (!release.upc || release.tracks.some((track) => !track.isrc)) fail(400, 'identifiers_required', 'Add a UPC and an ISRC for every track before approval.'); release.status = 'approved'; if (!release.stores.length) release.stores = state.stores.filter((store) => store.active).map((store) => ({ id: store.id, name: store.name, status: 'pending', url: null, reason: null })) }
    if (action === 'request-changes') { release.status = 'needs_changes'; release.staff_note = String(input.reason ?? 'Please review the release details.') }
    if (action === 'reject') { release.status = 'rejected'; release.staff_note = String(input.reason ?? 'Release rejected.') }
    if (action === 'takedown/process') release.status = 'taken_down'
    addEvent(release, action, String(input.reason ?? 'Updated by staff.')); notify(state, release.owner_id, 'Release status updated', `${release.title}: ${release.status}.`); writeState(state); return { release }
  }
  if (route.startsWith('/api/staff/releases/') && method === 'PATCH') {
    requireRole(state, ['staff', 'admin']); const [releaseId, storeId, action] = route.match(/^\/api\/staff\/releases\/([^/]+)\/stores\/([^/]+)\/(.+)$/)?.slice(1) ?? []; const release = state.releases.find((entry) => entry.id === releaseId); if (!release) fail(404, 'not_found', 'Release not found.')
    const store = release.stores.find((entry) => entry.id === storeId); if (!store) fail(404, 'not_found', 'Store not found.')
    if (action === 'delivered') { store.status = 'delivered'; store.url = String(input.url ?? '') }
    if (action === 'live') store.status = 'live'
    if (action === 'failed') { store.status = 'failed'; store.reason = String(input.reason ?? '') }
    release.status = release.stores.every((entry) => entry.status === 'live') ? 'live' : release.stores.some((entry) => entry.status === 'delivered' || entry.status === 'live') ? 'distributing' : release.stores.some((entry) => entry.status === 'failed') ? 'needs_changes' : 'approved'
    addEvent(release, `store_${action}`, `${store.name}: ${action}.`); writeState(state); return { release }
  }
  if (route === '/api/admin/overview' && method === 'GET') { requireRole(state, ['admin']); return { users: state.users.length, releases: state.releases.length, in_review: state.releases.filter((entry) => entry.status === 'in_review').length, pending_payouts: state.payouts.filter((entry) => entry.status === 'pending').length, ledger_cents: state.ledger.reduce((sum, entry) => sum + entry.amount_cents, 0), failures: state.releases.filter((entry) => entry.status === 'needs_changes').length } }
  if (route === '/api/admin/users' && method === 'POST') { requireRole(state, ['admin']); const email = String(input.email ?? '').trim().toLowerCase(), username = String(input.username ?? '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-z][a-z0-9_]{1,18}[a-z0-9]$/.test(username) || username.includes('__')) fail(400, 'validation_error', 'Enter a valid email and username.'); if (!['artist', 'label', 'staff', 'admin'].includes(String(input.role))) fail(400, 'validation_error', 'Choose a valid role.'); if (state.users.some((entry) => entry.email.toLowerCase() === email || entry.username.toLowerCase() === username)) fail(409, 'account_taken', 'That email or username is already in use.'); const created: User = { id: uid(), username, email, display_name: null, role: input.role as User['role'], status: 'active', onboarded: input.role === 'staff' || input.role === 'admin', plan: null, credits: 0, workspace: null }; state.users.unshift(created); audit(state, 'user_created_by_admin', created.username); writeState(state); return { user: created, message: 'Demo account created. Email delivery is simulated in demo mode.' } }
  if (route === '/api/admin/users' && method === 'GET') { requireRole(state, ['admin']); return { items: state.users } }
  if (route.match(/^\/api\/admin\/users\/[^/]+$/) && method === 'GET') { requireRole(state, ['admin']); const target = state.users.find((entry) => entry.id === parts.at(-1)); if (!target) fail(404, 'not_found', 'User not found.'); return { user: target, releases: state.releases.filter((entry) => entry.owner_id === target.id), ledger: state.ledger.filter((entry) => entry.user_id === target.id) } }
  if (route.startsWith('/api/admin/users/') && method === 'PATCH') { requireRole(state, ['admin']); const target = state.users.find((entry) => entry.id === parts.at(-1)); if (!target) fail(404, 'not_found', 'User not found.'); Object.assign(target, input); audit(state, 'user_updated', target.username); writeState(state); return { user: target } }
  if (route === '/api/admin/payouts' && method === 'GET') { requireRole(state, ['admin']); return { items: state.payouts } }
  if (route === '/api/admin/plans' && method === 'GET') { requireRole(state, ['admin']); return { items: state.plans } }
  if (route === '/api/admin/stores' && method === 'GET') { requireRole(state, ['admin']); return { items: state.stores } }
  if (route === '/api/admin/statements/dry-run' && method === 'POST') {
    requireRole(state, ['admin']); const rows = Array.isArray(input.csvRows) ? input.csvRows as Record<string, unknown>[] : []; const known = new Set(state.releases.flatMap((entry) => entry.tracks.map((track) => track.isrc)).filter(Boolean))
    const unmatched = rows.map((row, index) => { const isrc = String(row.isrc ?? '').trim(); const amount = Number(row.amount_cents); const units = Number(row.units); const error = !isrc ? 'ISRC is required.' : !known.has(isrc) ? 'ISRC does not match a demo release.' : !String(row.store ?? '').trim() ? 'Store is required.' : !String(row.territory ?? '').trim() ? 'Territory is required.' : !/^\d{4}-\d{2}$/.test(String(row.period ?? '')) ? 'Period must use YYYY-MM.' : !Number.isInteger(units) || units < 0 ? 'Units must be a non-negative integer.' : !Number.isInteger(amount) || amount <= 0 ? 'Amount must be positive integer cents.' : null; return error ? { row: index + 2, isrc, error } : null }).filter((row): row is { row: number; isrc: string; error: string } => Boolean(row))
    const matchedRows = rows.filter((_, index) => !unmatched.some((row) => row.row === index + 2))
    return { filename: String(input.filename ?? 'royalties.csv'), rows: rows.length, matched: matchedRows.length, unmatched, matched_rows: matchedRows }
  }
  if (route === '/api/admin/statements' && method === 'GET') { requireRole(state, ['admin']); return { items: state.statementImports } }
  const reverseStatementMatch = route.match(/^\/api\/admin\/statements\/([^/]+)\/reverse$/)
  if (reverseStatementMatch && method === 'POST') { requireRole(state, ['admin']); const statement = state.statementImports.find((entry) => entry.id === reverseStatementMatch[1]); if (!statement) fail(404, 'not_found', 'Statement import not found.'); if (statement.reversed) fail(409, 'already_reversed', 'This statement has already been reversed.'); const entries = state.ledger.filter((entry) => entry.memo === `Statement import ${statement.id}`); entries.forEach((entry) => state.ledger.unshift({ ...entry, id: uid(), kind: 'reversal', amount_cents: -entry.amount_cents, memo: `Reversal of ${statement.filename}`, created_at: now() })); statement.reversed = true; audit(state, 'statement_reversed', statement.filename); writeState(state); return { statement } }
  if (route === '/api/admin/statements/commit' && method === 'POST') {
    requireRole(state, ['admin']); const csvRows = Array.isArray(input.csvRows) ? input.csvRows as Record<string, unknown>[] : []; const statement = { id: uid(), filename: String(input.filename ?? 'royalties.csv'), rows: csvRows.length || Number(input.rows ?? 0), matched: 0, created_at: now(), reversed: false }
    for (const row of csvRows) {
      const isrc = String(row.isrc ?? '').trim(); const match = state.releases.flatMap((release) => release.tracks.map((track) => ({ release, track }))).find(({ track }) => track.isrc === isrc)
      if (!match) continue
      const shares = match.track.splits.filter((split) => split.status === 'accepted'); const amount = Math.round(Number(row.amount_cents ?? 0))
      if (!shares.length || !Number.isFinite(amount) || amount <= 0) continue
      const parts = allocate(amount, shares.map((split) => split.bps))
      shares.forEach((split, index) => { const owner = state.users.find((entry) => entry.id === split.holder_user_id); if (owner && parts[index]) state.ledger.unshift({ id: uid(), user_id: owner.id, release_id: match.release.id, kind: 'earning', amount_cents: parts[index], store: String(row.store ?? ''), territory: String(row.territory ?? ''), period: String(row.period ?? ''), memo: `Statement import ${statement.id}`, created_at: now() }) })
      statement.matched += 1
    }
    state.statementImports.unshift(statement); audit(state, 'statement_committed', statement.filename); writeState(state); return { statement }
  }
  if (route === '/api/admin/statements' && method === 'GET') return { items: state.statementImports }
  if (route === '/api/admin/rates' && method === 'PUT') { requireRole(state, ['admin']); state.fx = { rate: Number(input.rate ?? state.fx.rate), effective_at: now() }; audit(state, 'fx_rate_updated', String(state.fx.rate)); writeState(state); return { fx: state.fx } }
  if (route === '/api/admin/settings' && method === 'PUT') { requireRole(state, ['admin']); Object.assign(state.settings, input); audit(state, 'settings_updated', JSON.stringify(input)); writeState(state); return { settings: state.settings } }
  if (route === '/api/admin/plans' && method === 'PUT') { requireRole(state, ['admin']); const plan = state.plans.find((entry) => entry.id === input.id); if (plan) Object.assign(plan, input); audit(state, 'plan_updated', String(input.name ?? input.id)); writeState(state); return { items: state.plans } }
  if (route === '/api/admin/stores' && method === 'PUT') { requireRole(state, ['admin']); const store = state.stores.find((entry) => entry.id === input.id); if (store) Object.assign(store, input); audit(state, 'store_updated', String(input.name ?? input.id)); writeState(state); return { items: state.stores } }
  if (route === '/api/admin/audit' && method === 'GET') { requireRole(state, ['admin']); return { items: state.audit } }
  if (route === '/api/admin/ledger/reverse' && method === 'POST') { requireRole(state, ['admin']); const entry = state.ledger.find((item) => item.id === input.id); if (!entry) fail(404, 'not_found', 'Ledger entry not found.'); state.ledger.unshift({ ...entry, id: uid(), kind: 'reversal', amount_cents: -entry.amount_cents, memo: `Reversal of ${entry.id}`, created_at: now() }); audit(state, 'ledger_reversed', entry.id); writeState(state); return { ok: true } }
  if (route === '/api/support/contact' && method === 'POST') { const ticket: Ticket = { id: uid(), user_id: user.id, subject: String(input.subject ?? 'Contact request'), status: 'open', messages: [{ id: uid(), author: user.username, body: String(input.message ?? ''), created_at: now() }] }; state.tickets.unshift(ticket); writeState(state); return { ticket } }
  if (route.startsWith('/api/support/tickets/') && route.endsWith('/messages') && method === 'POST') { const ticket = state.tickets.find((entry) => entry.id === parts.at(-2)); if (!ticket) fail(404, 'not_found', 'Ticket not found.'); ticket.messages.push({ id: uid(), author: user.username, body: String(input.body ?? ''), created_at: now() }); writeState(state); return { ticket } }
  fail(404, 'not_found', `The demo transport does not recognize ${method} ${path}.`)
}

type Transport = { send(path: string, method: string, body?: unknown): Promise<unknown> }
const mockTransport: Transport = { async send(path, method, body) { await new Promise((resolve) => setTimeout(resolve, 90)); return mockSend(path, method, body) } }
const fetchTransport: Transport = {
  async send(path, method, body) {
    const response = await fetch(path, { method, credentials: 'same-origin', headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) { const parsed = apiErrorSchema.safeParse(payload); const error = parsed.success ? parsed.data.error : { code: 'request_failed', message: 'The request could not be completed.' }; throw Object.assign(new Error(error.message), { status: response.status, payload: parsed.success ? parsed.data : undefined }) }
    return payload
  },
}
const transport = (): Transport => process.env.NEXT_PUBLIC_USE_MOCKS === 'true' ? mockTransport : fetchTransport
const LIVE_FINANCIAL_PATH = /^\/api\/(?:overview(?:\/|$)|royalties(?:\/|$)|admin\/(?:statements|ledger|payouts|users|marketing)(?:\/|$)|payouts(?:\/|$)|bank-accounts(?:\/|$)|banks(?:\/|$)|support(?:\/|$)|contracts(?:\/|$)|marketing(?:\/|$))/
const LIVE_CONSENT_PATH = /^\/api\/splits\/[^/]+\/accept$/

export async function request<T>(path: string, schema: z.ZodType<T>, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const hasRightsDecision = method === 'PATCH' && /^\/api\/releases\/[^/]+$/.test(path) && Boolean(options.body && typeof options.body === 'object' && ('rights_version' in options.body || ('rights_accepted' in options.body && options.body.rights_accepted === true)))
  const useLiveTransport = LIVE_FINANCIAL_PATH.test(path) || LIVE_CONSENT_PATH.test(path) || hasRightsDecision
  const payload = await (useLiveTransport ? fetchTransport : transport()).send(path, method, options.body)
  return schema.parse(payload)
}
export async function uploadAsset(file: File, kind: 'audio' | 'artwork') {
  const contentType = file.type || (kind === 'audio' ? (/\.wav$/i.test(file.name) ? 'audio/wav' : 'audio/flac') : (/\.jpe?g$/i.test(file.name) ? 'image/jpeg' : 'image/png'))
  const upload = await request('/api/uploads/presign', z.object({ url: z.string().url().or(z.string().startsWith('memory://')), fileId: z.string() }), {
    method: 'POST',
    body: { kind, filename: file.name, size: file.size, contentType },
  })
  if (!upload.url.startsWith('memory://')) {
    const destination = new URL(upload.url)
    if (destination.protocol !== 'https:' && destination.protocol !== 'http:') throw new Error('The upload service returned an invalid destination.')
    const response = await fetch(destination, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file })
    if (!response.ok) throw new Error('The file could not be uploaded. Check the file and try again.')
  }
  await request(`/api/uploads/${encodeURIComponent(upload.fileId)}/complete`, z.object({ file: z.unknown() }), {
    method: 'POST',
    body: { size: file.size, contentType },
  })
  return { fileId: upload.fileId, contentType }
}

export const api = {
  get: <T>(path: string, schema: z.ZodType<T>) => request(path, schema),
  post: <T>(path: string, body: unknown, schema: z.ZodType<T>) => request(path, schema, { method: 'POST', body }),
  patch: <T>(path: string, body: unknown, schema: z.ZodType<T>) => request(path, schema, { method: 'PATCH', body }),
  put: <T>(path: string, body: unknown, schema: z.ZodType<T>) => request(path, schema, { method: 'PUT', body }),
  delete: <T>(path: string, schema: z.ZodType<T>) => request(path, schema, { method: 'DELETE' }),
  resetDemo: () => request('/api/demo/reset', okSchema, { method: 'POST' }),
  switchRole: (role: User['role']) => request('/api/demo/session/' + role, z.object({ user: userSchema }), { method: 'POST' }),
  currentUser: () => request('/api/me', meSchema),
  plans: () => request('/api/plans', responseSchemas.plans),
  stores: () => request('/api/stores', responseSchemas.stores),
  releases: () => request('/api/releases', responseSchemas.releases),
  createRelease: (input: unknown) => request('/api/releases', z.object({ release: releaseSchema }), { method: 'POST', body: input }),
  release: async (id: string) => {
    const result = await request(`/api/releases/${id}`, z.object({ release: releaseSchema }))
    if (!getDemoMode()) await loadRemoteMedia(id).catch(() => {})
    return result
  },
  updateRelease: (id: string, input: unknown) => request(`/api/releases/${id}`, z.object({ release: releaseSchema }), { method: 'PATCH', body: input }),
  addTrack: (id: string, input: unknown) => request(`/api/releases/${id}/tracks`, z.object({ track: trackSchema }), { method: 'POST', body: input }),
  checkout: (input: unknown) => request('/api/checkout', z.object({ authorizationUrl: z.string(), reference: z.string(), amount_kobo: z.number().int(), original_amount_kobo: z.number().int().optional(), discount_kobo: z.number().int().optional() }), { method: 'POST', body: input }),
  pay: (reference: string, action: 'success' | 'fail' | 'abandon') => request(`/api/mock/paystack/${reference}`, z.object({ payment: z.unknown() }), { method: 'POST', body: { action } }),
  overview: () => request('/api/overview', responseSchemas.overview),
  settings: () => request('/api/settings', responseSchemas.settings),
  billing: () => request('/api/billing', responseSchemas.billing),
  invoices: () => request('/api/invoices', responseSchemas.invoices),
  royaltySummary: () => request('/api/royalties/summary', responseSchemas.royaltySummary),
  paymentDetail: (reference: string) => request(`/api/mock/paystack/${reference}`, responseSchemas.paymentDetail),
  ledger: () => request('/api/royalties/ledger', responseSchemas.ledger),
  payouts: () => request('/api/payouts', responseSchemas.payouts),
  notifications: () => request('/api/notifications', responseSchemas.notifications),
  bankAccounts: () => request('/api/bank-accounts', responseSchemas.bankAccounts),
  tickets: () => request('/api/support/tickets', responseSchemas.tickets),
}
async function loadRemoteMedia(releaseId: string) {
  const media = await request(`/api/releases/${releaseId}/media`, z.object({ artwork_url: z.string().nullable(), tracks: z.record(z.string(), z.string()) }))
  if (media.artwork_url) artworkPreviews.set(releaseId, { url: media.artwork_url, width: 3000, height: 3000, type: 'image' })
  for (const [trackId, url] of Object.entries(media.tracks)) audioPreviewUrls.set(trackId, url)
}

export function getDemoMode() { return process.env.NEXT_PUBLIC_USE_MOCKS === 'true' }
export function resetDemoState() { clearMediaPreviews(); memoryState = null; try { window.localStorage.removeItem(STORAGE_KEY) } catch { /* use a fresh in-memory seed */ } }
export function formatMoney(cents: number, currency: 'USD' | 'NGN' = 'USD') { return new Intl.NumberFormat('en-NG', { style: 'currency', currency, minimumFractionDigits: 2 }).format(currency === 'USD' ? cents / 100 : cents / 100) }
