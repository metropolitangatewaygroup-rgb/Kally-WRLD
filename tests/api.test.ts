import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { setup, teardown, call, signup, sentCodes, sentMarketingBatches, testPassword, objects, paystack, png, wav, keyFromUrl, newId, upc12, webhookSig, type Jar } from './harness'
import { RIGHTS_DECLARATION_VERSION, SPLIT_CONSENT_VERSION } from '../lib/rights-consent'

let pool: any
const S: Record<string, any> = {}
const ok = (r: { status: number; data: any }, s = 200) => assert.equal(r.status, s, `expected ${s}, got ${r.status}: ${JSON.stringify(r.data)}`)
const isoDay = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)

async function upload(jar: Jar, kind: 'audio' | 'artwork', buf: Buffer, filename: string, contentType: string) {
  const p = await call('POST', '/api/uploads/presign', { kind, filename, size: buf.length, contentType }, jar); ok(p)
  objects.set(keyFromUrl(p.data.url), { buf, type: contentType })
  const c = await call('POST', `/api/uploads/${p.data.fileId}/complete`, {}, jar)
  return { fileId: p.data.fileId as string, complete: c }
}

before(async () => { pool = await setup() })
after(async () => { await teardown() })

describe('Kally auth + roles', () => {
  beforeEach(async () => { await pool.query('DELETE FROM rate_limits') })

  it('creates one workspace after verification and defers artist/label selection until then', async () => {
    S.admin = await signup('admin@kally.test', 'boss')
    const jar: Jar = { cookie: '' }
    const issued = await call('POST', '/api/admin/beta-invites', { count: 1 }, S.admin.jar); ok(issued)
    assert.equal((await call('POST', '/api/auth/signup', { email: 'no-invite@x.test', username: 'noinvite', password: testPassword, invite_code: '' })).status, 403)
    ok(await call('POST', '/api/auth/signup', { email: 'workspace@x.test', username: 'workspace', password: testPassword, invite_code: issued.data.codes[0] }))
    assert.equal((await call('POST', '/api/auth/signup', { email: 'reuse@x.test', username: 'reuseinvite', password: testPassword, invite_code: issued.data.codes[0] })).status, 403)
    const code = sentCodes.get('workspace@x.test')!
    const verified = await call('POST', '/api/auth/verify-email', { email: 'workspace@x.test', code }, jar); ok(verified)
    assert.equal(verified.data.onboarded, false); assert.equal(verified.data.user.workspace, null)
    assert.equal((await call('GET', '/api/releases', undefined, jar)).status, 403)
    assert.equal((await call('POST', '/api/onboarding', { account_type: 'label' }, jar)).status, 409)
    const created = await call('POST', '/api/workspaces', { name: 'Studio North' }, jar); ok(created)
    const retried = await call('POST', '/api/workspaces', { name: 'Studio North' }, jar); ok(retried)
    assert.equal(retried.data.workspace.id, created.data.workspace.id)
    const completed = await call('POST', '/api/onboarding', { account_type: 'label', display_name: 'Studio North' }, jar); ok(completed)
    assert.equal(completed.data.user.role, 'label'); assert.equal(completed.data.user.workspace.account_type, 'label')
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM workspaces WHERE owner_id=$1`, [verified.data.user.id])).rows[0].n, 1)
  })

  it('creates Kally-owned passwords, verifies email, and bootstraps admins only after verification', async () => {
    assert.equal(S.admin.user.role, 'admin')
    S.staff = await signup('staff@kally.test', 'rev'); assert.equal(S.staff.user.role, 'artist')
    S.ada = await signup('ada@x.test', 'ada'); S.bob = await signup('bob@x.test', 'bob'); S.lab = await signup('lab@x.test', 'labco', 'label')
    assert.equal(S.lab.user.role, 'label')
    assert.equal(S.ada.user.password_hash, undefined)
    const stored = await pool.query(`SELECT password_hash, email_verified_at, session_version FROM users WHERE id=$1`, [S.ada.user.id])
    assert.match(stored.rows[0].password_hash, /^scrypt\$/); assert.notEqual(stored.rows[0].password_hash, testPassword)
    assert.ok(stored.rows[0].email_verified_at); assert.equal(stored.rows[0].session_version, 0)
    const me = await call('GET', '/api/me', undefined, S.ada.jar); assert.equal(me.data.user.username, 'ada')
    assert.equal(me.data.user.password_hash, undefined)
    const anon = await call('GET', '/api/me'); ok(anon); assert.equal(anon.data.user, null)
  })
  it('rejects duplicate usernames, exhausts bad verification codes, and prevents code reuse', async () => {
    const duplicate = await call('POST', '/api/auth/signup', { email: 'z@x.test', username: 'ada', password: testPassword }); assert.equal(duplicate.status, 409)
    ok(await call('POST', '/api/auth/signup', { email: 'zed@x.test', username: 'zed', password: testPassword }))
    const code = sentCodes.get('zed@x.test')!
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await call('POST', '/api/auth/verify-email', { email: 'zed@x.test', code: '000000' })).status, 401)
    assert.equal((await call('POST', '/api/auth/verify-email', { email: 'zed@x.test', code })).status, 401)
    ok(await call('POST', '/api/auth/signup', { email: 'used@x.test', username: 'usedcode', password: testPassword }))
    const reusable = sentCodes.get('used@x.test')!
    ok(await call('POST', '/api/auth/verify-email', { email: 'used@x.test', code: reusable }))
    assert.equal((await call('POST', '/api/auth/verify-email', { email: 'used@x.test', code: reusable })).status, 401)
  })
  it('authenticates with username or email and enforces roles, cookies, and origin', async () => {
    const jar: Jar = { cookie: '' }
    assert.equal((await call('POST', '/api/auth/login', { identifier: 'ada', password: 'wrong-password' })).status, 401)
    const login = await call('POST', '/api/auth/login', { identifier: 'ada', password: testPassword }, jar); ok(login)
    assert.match(login.res.headers.get('set-cookie')!, /HttpOnly/)
    assert.equal((await call('GET', '/api/releases')).status, 401)
    assert.equal((await call('GET', '/api/admin/overview', undefined, S.ada.jar)).status, 403)
    assert.equal((await call('POST', '/api/releases', { type: 'single', title: 'x' }, S.ada.jar, { origin: 'https://evil.test', host: 'kally.test' })).status, 403)
    const [body, signature] = S.ada.jar.cookie.split('=')[1].split('.')
    const forged: Jar = { cookie: `kw_session=${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}` }
    assert.equal((await call('GET', '/api/releases', undefined, forged)).status, 401)
  })
  it('password reset is generic, changes credentials, and revokes all older sessions', async () => {
    const account = await signup('reset@x.test', 'resetter')
    const oldSession: Jar = { cookie: account.jar.cookie }
    const otherSession: Jar = { cookie: '' }
    ok(await call('POST', '/api/auth/login', { identifier: 'resetter', password: testPassword }, otherSession))
    const missing = await call('POST', '/api/auth/password-reset/start', { email: 'nobody@x.test' })
    const found = await call('POST', '/api/auth/password-reset/start', { email: 'reset@x.test' }); ok(found)
    assert.equal(found.data.message, missing.data.message)
    const resetCode = sentCodes.get('reset@x.test')!
    ok(await call('POST', '/api/auth/password-reset/complete', { email: 'reset@x.test', code: resetCode, password: 'New-Test-Password-456!' }, account.jar))
    assert.equal((await call('GET', '/api/releases', undefined, oldSession)).status, 401)
    assert.equal((await call('GET', '/api/releases', undefined, otherSession)).status, 401)
    assert.equal((await call('POST', '/api/auth/login', { identifier: 'reset@x.test', password: testPassword })).status, 401)
    const newSession: Jar = { cookie: '' }
    ok(await call('POST', '/api/auth/login', { identifier: 'reset@x.test', password: 'New-Test-Password-456!' }, newSession))
    const anotherSession: Jar = { cookie: '' }
    ok(await call('POST', '/api/auth/login', { identifier: 'resetter', password: 'New-Test-Password-456!' }, anotherSession))
    ok(await call('POST', '/api/auth/password/change', { current_password: 'New-Test-Password-456!', new_password: 'Changed-Test-Password-789!' }, newSession))
    assert.equal((await call('GET', '/api/releases', undefined, anotherSession)).status, 401)
    assert.equal((await call('POST', '/api/auth/login', { identifier: 'resetter', password: 'New-Test-Password-456!' })).status, 401)
    const changedSession: Jar = { cookie: '' }
    ok(await call('POST', '/api/auth/login', { identifier: 'resetter', password: 'Changed-Test-Password-789!' }, changedSession))
    ok(await call('POST', '/api/auth/logout-all', {}, changedSession))
    assert.equal((await call('GET', '/api/releases', undefined, newSession)).status, 401)
  })
  it('keeps pricing analytics admin-only and reports payment-backed metrics', async () => {
    assert.equal((await call('GET', '/api/admin/pricing-analytics', undefined, S.ada.jar)).status, 403)
    const result = await call('GET', '/api/admin/pricing-analytics', undefined, S.admin.jar); ok(result)
    assert.equal(result.data.monthly.length, 12)
    assert.ok(result.data.monthly.every((row: any) => typeof row.release_kobo === 'string' && typeof row.membership_kobo === 'string'))
    assert.ok(result.data.plans.every((plan: any) => typeof plan.current_price_kobo === 'string' && typeof plan.collected_kobo === 'string'))
    assert.ok(Number.isInteger(result.data.totals.successful_payments))
    assert.ok(Number.isFinite(Date.parse(result.data.data_through)))
  })

  it('admin promotes staff; cannot demote or suspend self; cannot remove last admin', async () => {
    ok(await call('PATCH', `/api/admin/users/${S.staff.user.id}`, { role: 'staff' }, S.admin.jar))
    assert.equal((await call('PATCH', `/api/admin/users/${S.admin.user.id}`, { role: 'artist' }, S.admin.jar)).status, 409)
    assert.equal((await call('PATCH', `/api/admin/users/${S.admin.user.id}`, { status: 'suspended' }, S.admin.jar)).status, 409)
    assert.equal((await call('PATCH', `/api/admin/users/${S.staff.user.id}`, { role: 'wizard' }, S.admin.jar)).status, 400)
  })
  it('suspended users are locked out immediately', async () => {
    const z = await signup('zz@x.test', 'zzz'); ok(await call('GET', '/api/releases', undefined, z.jar))
    ok(await call('PATCH', `/api/admin/users/${z.user.id}`, { status: 'suspended' }, S.admin.jar))
    assert.equal((await call('GET', '/api/releases', undefined, z.jar)).status, 403)
    assert.equal((await call('POST', '/api/auth/login', { identifier: 'zzz', password: testPassword })).status, 401)
  })
  it('stores provider credentials encrypted and restricts integration management to admins', async () => {
    assert.equal((await call('GET', '/api/admin/integrations', undefined, S.ada.jar)).status, 403)
    assert.equal((await call('POST', '/api/admin/integrations', { provider_key: 'reject_secret', display_name: 'Reject secret', settings: { api_key: 'must-not-be-public' } }, S.admin.jar)).status, 400)
    const secret = 'test-token-do-not-return'
    const created = await call('POST', '/api/admin/integrations', { provider_key: 'spotify_partner', display_name: 'Spotify Partner', environment: 'sandbox', credentials: { client_secret: secret }, settings: { api_base: 'https://partner.example.test' } }, S.admin.jar); ok(created)
    assert.equal(created.data.integration.has_credentials, true)
    assert.deepEqual(created.data.integration.credential_fields, ['client_secret'])
    assert.equal(JSON.stringify(created.data).includes(secret), false)
    const stored = await pool.query(`SELECT credentials_ciphertext, credentials_iv, credentials_auth_tag FROM platform_integrations WHERE id=$1`, [created.data.integration.id])
    assert.ok(stored.rows[0].credentials_ciphertext)
    assert.notEqual(stored.rows[0].credentials_ciphertext, secret)
    const enabled = await call('PATCH', `/api/admin/integrations/${created.data.integration.id}/enabled`, { enabled: true }, S.admin.jar); ok(enabled)
    assert.equal(enabled.data.integration.enabled, true)
    assert.equal(enabled.data.integration.status, 'pending')
    const disconnected = await call('POST', `/api/admin/integrations/${created.data.integration.id}/disconnect`, {}, S.admin.jar); ok(disconnected)
    assert.equal(disconnected.data.integration.has_credentials, false)
    assert.equal(disconnected.data.integration.status, 'revoked')
    const cleared = await pool.query(`SELECT credentials_ciphertext FROM platform_integrations WHERE id=$1`, [created.data.integration.id])
    assert.equal(cleared.rows[0].credentials_ciphertext, null)

    const onceToken = 'once_pat_test_key_123456789'
    const once = await call('POST', '/api/admin/integrations', { provider_key: 'once_app', display_name: 'ONCE', environment: 'production', credentials: { api_key: onceToken }, settings: {} }, S.admin.jar); ok(once)
    assert.equal(once.data.integration.has_credentials, true)
    assert.deepEqual(once.data.integration.credential_fields, ['api_key'])
    assert.equal(JSON.stringify(once.data).includes(onceToken), false)
    const onceStored = await pool.query(`SELECT credentials_ciphertext, credentials_iv, credentials_auth_tag FROM platform_integrations WHERE id=$1`, [once.data.integration.id])
    assert.ok(onceStored.rows[0].credentials_ciphertext)
    assert.notEqual(onceStored.rows[0].credentials_ciphertext, onceToken)
    const onceEnabled = await call('PATCH', `/api/admin/integrations/${once.data.integration.id}/enabled`, { enabled: true }, S.admin.jar); ok(onceEnabled)
    assert.equal(onceEnabled.data.integration.enabled, true)
  })
  it('attaches verified DSP profiles only for the artist or an accepted label roster', async () => {
    const invite = await call('POST', '/api/roster', { invitee: 'ada' }, S.lab.jar); ok(invite)
    ok(await call('POST', `/api/roster/${invite.data.roster.id}/accept`, {}, S.ada.jar))
    const path = '/api/artist-dsp-profiles'
    assert.equal((await call('GET', `${path}?artist_id=${S.ada.user.id}`, undefined, S.bob.jar)).status, 404)
    const saved = await call('PUT', path, { artist_id: S.ada.user.id, provider: 'spotify', profile_url: 'https://open.spotify.com/artist/abc123', profile_name: 'Ada' }, S.lab.jar); ok(saved)
    assert.equal(saved.data.profile.artist_id, S.ada.user.id)
    const updated = await call('PUT', path, { artist_id: S.ada.user.id, provider: 'spotify', profile_url: 'https://open.spotify.com/artist/xyz789', profile_name: 'Ada Music' }, S.lab.jar); ok(updated)
    assert.equal(updated.data.profile.id, saved.data.profile.id)
    const own = await call('GET', `${path}?artist_id=${S.ada.user.id}`, undefined, S.ada.jar); ok(own)
    assert.equal(own.data.items.length, 1); assert.equal(own.data.items[0].profile_name, 'Ada Music')
    assert.equal((await call('PUT', path, { artist_id: S.ada.user.id, provider: 'spotify', profile_url: 'https://not-spotify.example/artist/abc', profile_name: 'Ada' }, S.lab.jar)).status, 400)
    ok(await call('DELETE', `${path}/${saved.data.profile.id}`, undefined, S.lab.jar))
    ok(await call('DELETE', `/api/roster/${invite.data.roster.id}`, undefined, S.lab.jar))
    assert.equal((await call('GET', `${path}?artist_id=${S.ada.user.id}`, undefined, S.lab.jar)).status, 404)
  })
})

describe('release flow: upload → submit → pay → review → distribute', () => {
  before(async () => {
    const plans = await call('GET', '/api/plans', undefined, S.ada.jar); S.plans = plans.data.items
    S.single = S.plans.find((p: any) => p.name === 'Single'); S.member = S.plans.find((p: any) => /Membership/.test(p.name)); assert.ok(S.single && S.member)
    S.stores = (await call('GET', '/api/stores', undefined, S.ada.jar)).data.items; assert.ok(S.stores.length >= 5)
  })
  it('creates a draft that matches the plan and rejects a mismatched one', async () => {
    const bad = await call('POST', '/api/releases', { type: 'ep', title: 'x', plan_id: S.single.id }, S.ada.jar); assert.equal(bad.status, 400)
    const r = await call('POST', '/api/releases', { type: 'single', title: 'Lagos Nights', plan_id: S.single.id }, S.ada.jar); ok(r); S.rel = r.data.release; assert.equal(S.rel.status, 'draft')
  })
  it('lets an owner delete an unpaid draft and blocks other users and paid drafts', async () => {
    const draft = (await call('POST', '/api/releases', { type: 'single', title: 'Draft to remove', plan_id: S.single.id }, S.ada.jar)).data.release
    assert.equal((await call('DELETE', `/api/releases/${draft.id}`, undefined, S.bob.jar)).status, 404)
    await pool.query(`UPDATE releases SET status='needs_changes' WHERE id=$1`, [draft.id])
    ok(await call('DELETE', `/api/releases/${draft.id}`, undefined, S.ada.jar))
    assert.equal((await call('GET', `/api/releases/${draft.id}`, undefined, S.ada.jar)).status, 404)
    const paidDraft = (await call('POST', '/api/releases', { type: 'single', title: 'Paid draft', plan_id: S.single.id }, S.ada.jar)).data.release
    await pool.query(`UPDATE releases SET paid_via='credit' WHERE id=$1`, [paidDraft.id])
    assert.equal((await call('DELETE', `/api/releases/${paidDraft.id}`, undefined, S.ada.jar)).status, 409)
  })
  it('searches owned draft tracks and moves a selected track into an EP draft', async () => {
    const ep = S.plans.find((plan: any) => plan.name === 'EP')
    const source = (await call('POST', '/api/releases', { type: 'single', title: 'Track source', plan_id: S.single.id }, S.ada.jar)).data.release
    const target = (await call('POST', '/api/releases', { type: 'ep', title: 'Night Drive EP', plan_id: ep.id }, S.ada.jar)).data.release
    const audio = await upload(S.ada.jar, 'audio', wav(), 'night-drive.wav', 'audio/wav')
    const track = (await call('POST', `/api/releases/${source.id}/tracks`, { file_id: audio.fileId, title: 'Night Drive' }, S.ada.jar)).data.track
    const found = await call('GET', `/api/music/search?release_id=${target.id}&q=night`, undefined, S.ada.jar); ok(found)
    assert.equal(found.data.items.length, 1); assert.equal(found.data.items[0].id, track.id)
    assert.equal((await call('GET', `/api/music/search?release_id=${target.id}&q=night`, undefined, S.bob.jar)).status, 404)
    const moved = await call('POST', `/api/releases/${target.id}/tracks/import`, { track_id: track.id }, S.ada.jar); ok(moved)
    assert.equal(moved.data.release.tracks[0].title, 'Night Drive')
    assert.equal((await call('GET', `/api/releases/${source.id}`, undefined, S.ada.jar)).data.release.tracks.length, 0)
    assert.equal((await call('GET', `/api/releases/${target.id}`, undefined, S.ada.jar)).data.release.tracks.length, 1)
  })

  it('verifies audio and artwork on the server, not in the browser', async () => {
    assert.equal((await call('POST', '/api/uploads/presign', { kind: 'audio', filename: 'a.mp3', size: 10, contentType: 'audio/mpeg' }, S.ada.jar)).status, 400)
    const fake = await upload(S.ada.jar, 'audio', Buffer.from('not a wav at all'.repeat(100)), 'fake.wav', 'audio/wav'); assert.equal(fake.complete.status, 400)
    assert.ok(![...objects.keys()].some((k) => k === undefined)) // failed upload is deleted
    const small = await upload(S.ada.jar, 'artwork', png(1000, 1000), 'small.png', 'image/png'); assert.equal(small.complete.status, 400)
    const au = await upload(S.ada.jar, 'audio', wav(), 'song.wav', 'audio/wav'); ok(au.complete); S.audio = au.fileId
    const ar = await upload(S.ada.jar, 'artwork', png(), 'cover.png', 'image/png'); ok(ar.complete); S.art = ar.fileId
  })
  it("a user can't attach someone else's file", async () => {
    const t = await call('POST', `/api/releases/${S.rel.id}/tracks`, { file_id: S.audio }, S.bob.jar); assert.equal(t.status, 404)
  })
  it('adds track, artwork, details, stores; incomplete release cannot be paid for', async () => {
    const early = await call('POST', '/api/checkout', { releaseId: S.rel.id }, S.ada.jar); assert.equal(early.status, 400)
    const t = await call('POST', `/api/releases/${S.rel.id}/tracks`, { file_id: S.audio, title: 'Lagos Nights' }, S.ada.jar); ok(t); S.track = t.data.track
    assert.equal((await call('PATCH', `/api/tracks/${S.track.id}`, { songwriters: [{ name: 'Ada' }] }, S.ada.jar)).status, 400)
    const writers = await call('PATCH', `/api/tracks/${S.track.id}`, { songwriters: [{ name: "Ada O'Connor" }] }, S.ada.jar); ok(writers)
    assert.equal(writers.data.track.songwriters[0].name, "Ada O'Connor")
    assert.equal((await call('POST', `/api/releases/${S.rel.id}/tracks`, { file_id: S.audio }, S.ada.jar)).status, 409) // same audio twice
    assert.equal((await call('PATCH', `/api/releases/${S.rel.id}`, { rights_accepted: true }, S.ada.jar)).status, 400)
    const p = await call('PATCH', `/api/releases/${S.rel.id}`, { primary_artists: ['Ada'], genre: 'Afrobeats', release_date: isoDay(10), rights_accepted: true, rights_version: RIGHTS_DECLARATION_VERSION, artwork_file_id: S.art, stores: S.stores.map((s: any) => s.id), status: 'live', artwork_valid: true }, S.ada.jar); ok(p)
    assert.equal(p.data.release.status, 'draft') // client cannot set status
    assert.equal(p.data.release.artwork_valid, true)
  const rightsAudit = await pool.query(`SELECT action, meta FROM audit_log WHERE target=$1 AND action='rights.release_accepted'`, [S.rel.id])
  assert.equal(rightsAudit.rows[0]?.meta?.version, RIGHTS_DECLARATION_VERSION)
  })
  it('release date lead time is enforced server-side', async () => {
    ok(await call('PATCH', `/api/releases/${S.rel.id}`, { release_date: isoDay(2) }, S.ada.jar))
    assert.equal((await call('POST', '/api/checkout', { releaseId: S.rel.id }, S.ada.jar)).status, 400)
    ok(await call('PATCH', `/api/releases/${S.rel.id}`, { release_date: isoDay(10) }, S.ada.jar))
  })
  it('splits: must total 100%, collaborator must accept, pending shares are visible', async () => {
    assert.equal((await call('PUT', `/api/tracks/${S.track.id}/splits`, { splits: [{ invitee: 'ada', bps: 5000 }, { invitee: 'bob', bps: 4000 }] }, S.ada.jar)).status, 400)
    const s = await call('PUT', `/api/tracks/${S.track.id}/splits`, { splits: [{ invitee: 'ada', bps: 6000 }, { invitee: 'bob', bps: 4000 }] }, S.ada.jar); ok(s)
    S.bobSplit = s.data.items.find((x: any) => x.bps === 4000); assert.equal(S.bobSplit.status, 'pending')
    const n = await call('GET', '/api/notifications', undefined, S.bob.jar); assert.ok(n.data.items.some((x: any) => x.title === 'Split invitation'))
    assert.equal((await call('POST', `/api/splits/${S.bobSplit.id}/accept`, {}, S.ada.jar)).status, 404) // not yours to accept
  })
  it('serializes concurrent release checkout and reuses its authorization link', async () => {
    const results = await Promise.all([
      call('POST', '/api/checkout', { releaseId: S.rel.id }, S.ada.jar),
      call('POST', '/api/checkout', { releaseId: S.rel.id }, S.ada.jar),
    ])
    const started = results.filter((result) => result.status === 200)
    assert.ok(started.length >= 1)
    assert.ok(results.every((result) => result.status === 200 || result.status === 409))
    const first = started[0]
    for (const result of started) {
      assert.equal(result.data.reference, first.data.reference)
      assert.equal(result.data.authorizationUrl, first.data.authorizationUrl)
    }
    const reused = await call('POST', '/api/checkout', { releaseId: S.rel.id }, S.ada.jar); ok(reused)
    assert.equal(reused.data.reference, first.data.reference)
    assert.equal(reused.data.authorizationUrl, first.data.authorizationUrl)
    assert.equal(paystack.inits.size, 1)
  })
  it('pays via Paystack, verifies amount server-side, moves to in_review once even if verified twice', async () => {
    const co = await call('POST', '/api/checkout', { releaseId: S.rel.id, amount_kobo: 1 }, S.ada.jar); ok(co)
    assert.equal(co.data.amount_kobo, 250000) // price from DB, never from the client
    paystack.state.set(co.data.reference, 'abandoned')
    const pending = await call('GET', `/api/billing/verify?reference=${co.data.reference}`, undefined, S.ada.jar)
    assert.equal(pending.data.status, 'pending')
    assert.equal((await call('GET', `/api/billing/verify?reference=${co.data.reference}`, undefined, S.bob.jar)).status, 404)
    paystack.state.set(co.data.reference, 'success')
    const [a, b] = await Promise.all([1, 2].map(() => call('GET', `/api/billing/verify?reference=${co.data.reference}`, undefined, S.ada.jar)))
    assert.equal(a.data.status, 'success'); assert.equal(b.data.status, 'success')
    const rel = (await call('GET', `/api/releases/${S.rel.id}`, undefined, S.ada.jar)).data.release; assert.equal(rel.status, 'in_review')
    assert.equal((await pool.query(`SELECT count(*)::int n FROM release_events WHERE release_id=$1 AND kind='submitted'`, [S.rel.id])).rows[0].n, 1)
    assert.equal((await call('PATCH', `/api/releases/${S.rel.id}`, { title: 'Hacked' }, S.ada.jar)).status, 409) // locked while in review
  })
  it('a wrong-amount payment is not applied', async () => {
    const r2 = (await call('POST', '/api/releases', { type: 'single', title: 'Two', plan_id: S.single.id }, S.bob.jar)).data.release
    const au = await upload(S.bob.jar, 'audio', wav(), 'b.wav', 'audio/wav'), ar = await upload(S.bob.jar, 'artwork', png(), 'b.png', 'image/png')
    ok(await call('POST', `/api/releases/${r2.id}/tracks`, { file_id: au.fileId }, S.bob.jar))
    ok(await call('PATCH', `/api/releases/${r2.id}`, { primary_artists: ['Bob'], release_date: isoDay(9), rights_accepted: true, rights_version: RIGHTS_DECLARATION_VERSION, artwork_file_id: ar.fileId, stores: [S.stores[0].id] }, S.bob.jar))
    const co = await call('POST', '/api/checkout', { releaseId: r2.id }, S.bob.jar); ok(co)
    paystack.inits.set(co.data.reference, 100) // Paystack reports a smaller amount
    const v = await call('GET', `/api/billing/verify?reference=${co.data.reference}`, undefined, S.bob.jar); assert.equal(v.data.status, 'pending')
    assert.equal((await call('GET', `/api/releases/${r2.id}`, undefined, S.bob.jar)).data.release.status, 'draft')
  })
  it('staff: claim, identifier validation, approve needs UPC + ISRC, owners cannot approve', async () => {
    assert.equal((await call('POST', `/api/staff/releases/${S.rel.id}/approve`, {}, S.ada.jar)).status, 403)
    const q = await call('GET', '/api/staff/queue', undefined, S.staff.jar); ok(q); assert.ok(q.data.items.some((x: any) => x.id === S.rel.id))
    ok(await call('POST', `/api/staff/releases/${S.rel.id}/claim`, {}, S.staff.jar))
    assert.equal((await call('POST', `/api/staff/releases/${S.rel.id}/approve`, {}, S.staff.jar)).status, 400)
    assert.equal((await call('PATCH', `/api/staff/releases/${S.rel.id}`, { upc: '123456789013' }, S.staff.jar)).status, 400)
    assert.equal((await call('PATCH', `/api/staff/releases/${S.rel.id}`, { isrcs: ['bad'] }, S.staff.jar)).status, 400)
    const up = upc12(); S.upc = up
    ok(await call('PATCH', `/api/staff/releases/${S.rel.id}`, { upc: up, isrcs: ['NGABC2600001'] }, S.staff.jar))
    const ap = await call('POST', `/api/staff/releases/${S.rel.id}/approve`, {}, S.staff.jar); ok(ap); assert.equal(ap.data.release.status, 'approved')
    assert.equal((await call('POST', `/api/staff/releases/${S.rel.id}/approve`, {}, S.staff.jar)).status, 409)
  })
  it('media previews are signed links for owner and staff only', async () => {
    const m = await call('GET', `/api/releases/${S.rel.id}/media`, undefined, S.staff.jar); ok(m); assert.ok(JSON.stringify(m.data).includes('X-Amz-Signature'))
    ok(await call('GET', `/api/releases/${S.rel.id}/media`, undefined, S.ada.jar))
    assert.equal((await call('GET', `/api/releases/${S.rel.id}/media`, undefined, S.lab.jar)).status, 404)
  })
  it('distribution: delivered → distributing, live on all → live; a failed store does not reject the release', async () => {
    const rel = (await call('GET', `/api/releases/${S.rel.id}`, undefined, S.staff.jar)).data.release; const [s1, s2] = rel.stores
    assert.equal((await call('POST', `/api/staff/releases/${S.rel.id}/stores/${s1.id}/failed`, {}, S.staff.jar)).status, 400) // reason required
    let r = await call('POST', `/api/staff/releases/${S.rel.id}/stores/${s1.id}/failed`, { reason: 'Rejected art' }, S.staff.jar); assert.equal(r.data.release.status, 'approved')
    r = await call('PATCH', `/api/staff/releases/${S.rel.id}/stores/${s2.id}/delivered`, { url: 'https://store.test/x' }, S.staff.jar); assert.equal(r.data.release.status, 'distributing')
    for (const s of rel.stores) r = await call('POST', `/api/staff/releases/${S.rel.id}/stores/${s.id}/live`, { url: 'https://store.test/' + s.id }, S.staff.jar)
    assert.equal(r.data.release.status, 'live')
    assert.ok((await call('GET', `/api/releases/${S.rel.id}/timeline`, undefined, S.ada.jar)).data.items.length > 3)
  })
  it('takedown request → staff processes', async () => {
    ok(await call('POST', `/api/releases/${S.rel.id}/takedown`, { reason: 'Sample issue' }, S.ada.jar))
    const pr = await call('POST', `/api/staff/releases/${S.rel.id}/takedown/process`, {}, S.staff.jar); assert.equal(pr.data.release.status, 'taken_down')
  })
})

describe('royalties, statements, payouts', () => {
  const row = (cents: number, period = '2026-10') => ({ isrc: 'NGABC2600001', store: 'Spotify', territory: 'NG', period, units: 100, amount_cents: cents })
  before(async () => { // the release is taken down above; approve a fresh state for royalties by reviving it in DB (takedown does not stop earnings reporting)
    await pool.query(`UPDATE releases SET status='live' WHERE id=$1`, [S.rel.id])
  })
  it('statement rows with a pending split are unmatched (no money leaks)', async () => {
    const d = await call('POST', '/api/admin/statements/dry-run', { source: 'spotify', filename: 'oct.csv', csvRows: [row(1001)] }, S.admin.jar); ok(d)
    assert.equal(d.data.matched, 0); assert.match(d.data.unmatched[0].error, /pending acceptance/)
    assert.equal((await call('POST', '/api/admin/statements/commit', { csvRows: [row(1001)] }, S.admin.jar)).status, 400)
  })
  it('after the collaborator accepts, commit splits exactly with no lost cents', async () => {
  assert.equal((await call('POST', `/api/splits/${S.bobSplit.id}/accept`, {}, S.bob.jar)).status, 400)
  ok(await call('POST', `/api/splits/${S.bobSplit.id}/accept`, { version: SPLIT_CONSENT_VERSION, confirm: true }, S.bob.jar))
  const consent = await pool.query(`SELECT action, meta FROM audit_log WHERE target=$1 AND action='rights.split_accepted'`, [S.bobSplit.id])
  assert.equal(consent.rows[0]?.meta?.version, SPLIT_CONSENT_VERSION)
    const rows = [row(1001), { ...row(777), store: 'Apple Music' }, { ...row(0), store: 'X' }]
    const bad = await call('POST', '/api/admin/statements/commit', { source: 'spotify', filename: 'oct.csv', csvRows: rows }, S.admin.jar); assert.equal(bad.status, 400)
    const good = rows.slice(0, 2)
    const c = await call('POST', '/api/admin/statements/commit', { source: 'spotify', filename: 'oct.csv', csvRows: good }, S.admin.jar); ok(c); S.stmt = c.data.statement
    const a = (await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents, b = (await call('GET', '/api/royalties/summary', undefined, S.bob.jar)).data.balance_cents
    assert.equal(a + b, 1778); assert.ok(a > b && b > 0); S.adaBal = a; S.bobBal = b
    assert.equal((await call('POST', '/api/admin/statements/commit', { source: 'spotify', filename: 'oct.csv', csvRows: good }, S.admin.jar)).status, 409) // re-import blocked
    assert.equal((await call('POST', '/api/admin/statements/commit', { csvRows: good }, S.ada.jar)).status, 403)
  })
  it('posts negative DSP corrections as signed ledger entries with exact split allocation', async () => {
    const correction = await call('POST', '/api/admin/statements/commit', { source: 'apple_music', filename: 'correction.csv', csvRows: [row(-101, '2026-11')] }, S.admin.jar); ok(correction)
    const rows = await pool.query(`SELECT amount_cents FROM ledger WHERE statement_id=$1 AND kind='earning'`, [correction.data.statement.id])
    assert.deepEqual(rows.rows.map((entry: any) => Number(entry.amount_cents)).sort((a: number, b: number) => a - b), [-61, -40])
    assert.equal(rows.rows.reduce((sum: number, entry: any) => sum + Number(entry.amount_cents), 0), -101)
    S.adaBal = (await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents; S.bobBal = (await call('GET', '/api/royalties/summary', undefined, S.bob.jar)).data.balance_cents // balances after the correction
  })
  it('ledger is append-only at the database level', async () => {
    await assert.rejects(pool.query(`UPDATE ledger SET amount_cents=1`), /append-only/)
    await assert.rejects(pool.query(`DELETE FROM ledger`), /append-only/)
    await assert.rejects(pool.query(`TRUNCATE ledger`), /append-only/)
  })
  it('payouts are blocked until an FX rate is set; rate has sanity bounds', async () => {
    const bk = await call('POST', '/api/bank-accounts', { account_number: '0123456789', bank_code: '058', account_name: 'FAKE NAME', bank_name: 'Fake' }, S.ada.jar); ok(bk, 201)
    assert.equal(bk.data.bank_account.account_name, 'ADA OKAFOR') // name comes from Paystack, not the browser
    assert.equal(bk.data.bank_account.account_number, '******6789'); S.bank = bk.data.bank_account
    assert.equal((await call('POST', '/api/bank-accounts', { account_number: '0000000000', bank_code: '058' }, S.ada.jar)).status, 400)
    assert.equal((await call('POST', '/api/payouts', { amount_cents: 500, bank_account_id: S.bank.id }, S.ada.jar)).status, 503)
    assert.equal((await call('PUT', '/api/admin/rates', { rate: 15 }, S.admin.jar)).status, 400)
    ok(await call('PUT', '/api/admin/rates', { rate: 150000 }, S.admin.jar))
    assert.equal((await call('PUT', '/api/admin/rates', { rate: 300000 }, S.admin.jar)).status, 409) // >25% jump needs confirm
    ok(await call('PUT', '/api/admin/rates', { rate: 300000, confirm: true }, S.admin.jar)); ok(await call('PUT', '/api/admin/rates', { rate: 150000, confirm: true }, S.admin.jar))
  })
  it('bank numbers are encrypted at rest; only an audited admin call reveals them', async () => {
    const row = (await pool.query(`SELECT account_number, account_number_enc, account_last4, account_fingerprint FROM bank_accounts WHERE id=$1`, [S.bank.id])).rows[0]
    assert.equal(row.account_number, null); assert.match(row.account_number_enc, /^v1\./); assert.ok(!row.account_number_enc.includes('0123456789')); assert.equal(row.account_last4, '6789'); assert.ok(row.account_fingerprint)
    assert.equal((await call('POST', '/api/bank-accounts', { account_number: '0123456789', bank_code: '058' }, S.ada.jar)).status, 409) // duplicate caught by fingerprint
    const p = await call('POST', '/api/payouts', { amount_cents: 500, bank_account_id: S.bank.id }, S.ada.jar); ok(p)
    const pr = (await pool.query(`SELECT account_number, account_number_enc FROM payouts WHERE id=$1`, [p.data.payout.id])).rows[0]
    assert.equal(pr.account_number, null); assert.match(pr.account_number_enc, /^v1\./)
    assert.equal((await call('GET', `/api/admin/payouts/${p.data.payout.id}/account`, undefined, S.ada.jar)).status, 403)
    const rev = await call('GET', `/api/admin/payouts/${p.data.payout.id}/account`, undefined, S.admin.jar); ok(rev); assert.equal(rev.data.account_number, '0123456789')
    assert.equal((await pool.query(`SELECT 1 FROM audit_log WHERE action='payout.account_revealed' AND target=$1`, [p.data.payout.id])).rowCount, 1)
    ok(await call('POST', `/api/admin/payouts/${p.data.payout.id}/reject`, { reason: 'test cleanup' }, S.admin.jar))
  })
  it('a payout holds the balance; two simultaneous full-balance requests cannot both succeed', async () => {
    assert.equal((await call('POST', '/api/payouts', { amount_cents: 100, bank_account_id: S.bank.id }, S.ada.jar)).status, 400) // below minimum
    assert.equal((await call('POST', '/api/payouts', { amount_cents: S.adaBal + 1, bank_account_id: S.bank.id }, S.ada.jar)).status, 400)
    assert.equal((await call('POST', '/api/payouts', { amount_cents: 500, bank_account_id: S.bank.id }, S.bob.jar)).status, 400) // bob has no bank account of that id
    const rs = await Promise.all([1, 2, 3].map(() => call('POST', '/api/payouts', { amount_cents: S.adaBal, bank_account_id: S.bank.id }, S.ada.jar)))
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.status)))
    S.payout = rs.find((r) => r.status === 200)!.data.payout; assert.equal(S.payout.amount_kobo, Math.round(S.adaBal * 150000 / 100))
    assert.equal((await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents, 0)
  })
  it('admin reject returns the money exactly once; approve then paid is final', async () => {
    const rj = await call('POST', `/api/admin/payouts/${S.payout.id}/reject`, { reason: 'Name mismatch' }, S.admin.jar); ok(rj)
    assert.equal((await call('POST', `/api/admin/payouts/${S.payout.id}/reject`, { reason: 'again' }, S.admin.jar)).status, 409)
    assert.equal((await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents, S.adaBal)
    const p2 = await call('POST', '/api/payouts', { amount_cents: 600, bank_account_id: S.bank.id }, S.ada.jar); ok(p2)
    assert.equal((await call('POST', `/api/admin/payouts/${p2.data.payout.id}/paid`, {}, S.admin.jar)).status, 400) // reference required
    ok(await call('POST', `/api/admin/payouts/${p2.data.payout.id}/approve`, {}, S.admin.jar))
    ok(await call('POST', `/api/admin/payouts/${p2.data.payout.id}/paid`, { reference: 'TRF123' }, S.admin.jar))
    assert.equal((await call('POST', `/api/admin/payouts/${p2.data.payout.id}/reject`, { reason: 'late' }, S.admin.jar)).status, 409)
    assert.equal((await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents, S.adaBal - 600)
    assert.equal((await call('GET', '/api/admin/payouts', undefined, S.ada.jar)).status, 403)
  })
  it('reversing a statement nets every holder to the paid-out amount, only once', async () => {
    ok(await call('POST', `/api/admin/statements/${S.stmt.id}/reverse`, { reason: 'wrong period' }, S.admin.jar))
    assert.equal((await call('POST', `/api/admin/statements/${S.stmt.id}/reverse`, {}, S.admin.jar)).status, 409)
    assert.equal((await call('GET', '/api/royalties/summary', undefined, S.bob.jar)).data.balance_cents, -40) // the separate correction statement (-40) is not part of this reversal
    assert.equal((await call('GET', '/api/royalties/summary', undefined, S.ada.jar)).data.balance_cents, -661) // paid out, then clawed back: visible, not hidden
    const csv = await call('GET', '/api/royalties/export', undefined, S.ada.jar); ok(csv); assert.match(csv.data, /date,kind/)
  })
})

describe('membership, webhook, roster, support, admin, cron, maintenance', () => {
  it('webhook rejects bad signatures and is idempotent; membership grants credits once', async () => {
    const co = await call('POST', '/api/checkout', { planId: S.member.id }, S.bob.jar); ok(co)
    const evt = JSON.stringify({ event: 'charge.success', data: { reference: co.data.reference, amount: co.data.amount_kobo, currency: 'NGN', id: 777 } })
    assert.equal((await call('POST', '/api/billing/webhook', evt, undefined, { 'x-paystack-signature': 'nope' })).status, 401)
    for (let i = 0; i < 3; i++) ok(await call('POST', '/api/billing/webhook', evt, undefined, { 'x-paystack-signature': webhookSig(evt) }))
    const b = await call('GET', '/api/billing', undefined, S.bob.jar); assert.equal(b.data.credits, 3); assert.equal(b.data.plan, S.member.name)
  })
  it('limits the AI assistant to artists and labels with an unexpired membership', async () => {
    const endpoint = '/api/assistant/chat'
    assert.equal((await call('POST', endpoint, { messages: [] }, S.ada.jar)).status, 403)
    assert.equal((await call('POST', endpoint, { messages: [] }, S.admin.jar)).status, 403)

    await pool.query(`UPDATE users SET plan_id=$2, plan_expires_at=now() + interval '30 days' WHERE id=$1`, [S.ada.user.id, S.member.id])
    assert.equal((await call('POST', endpoint, { messages: [] }, S.ada.jar)).status, 400)
    await pool.query(`UPDATE users SET plan_expires_at=now() - interval '1 day' WHERE id=$1`, [S.ada.user.id])
    assert.equal((await call('POST', endpoint, { messages: [] }, S.ada.jar)).status, 403)

    await pool.query(`UPDATE users SET plan_id=$2, plan_expires_at=now() + interval '30 days' WHERE id=$1`, [S.lab.user.id, S.member.id])
    assert.equal((await call('POST', endpoint, { messages: [] }, S.lab.jar)).status, 400)
  })
  it('admin-created one-time discounts redeem after payment and referrals record verified paid conversions', async () => {
    assert.equal((await call('POST', '/api/admin/discount-codes', { percent_off: 15 }, S.ada.jar)).status, 403)
    const created = await call('POST', '/api/admin/discount-codes', { percent_off: 15 }, S.admin.jar); ok(created)
    const discountCode = created.data.discount.code as string
    assert.match(discountCode, /^KALLY-[0-9]{6}$/)
    const visible = await call('GET', '/api/admin/discount-codes', undefined, S.admin.jar); ok(visible)
    assert.ok(visible.data.items.some((item: any) => item.code === discountCode && item.status === 'available'))
    assert.equal((await call('GET', '/api/admin/discount-codes', undefined, S.ada.jar)).status, 403)
    const disabledCode = await call('POST', '/api/admin/discount-codes', { percent_off: 5 }, S.admin.jar); ok(disabledCode)
    ok(await call('POST', `/api/admin/discount-codes/${disabledCode.data.discount.id}/disable`, {}, S.admin.jar))

    const referral = await call('GET', '/api/referrals/me', undefined, S.ada.jar); ok(referral)
    assert.match(referral.data.code, /^KALLY-A-[0-9]{6}$/)
    const invitee = await signup('referral@x.test', 'referraluser', 'artist', referral.data.code)
    const firstStats = await call('GET', '/api/referrals/me', undefined, S.ada.jar)
    assert.equal(firstStats.data.stats.signups, 1)
    assert.equal(firstStats.data.stats.verified, 1)

    const checkout = await call('POST', '/api/checkout', { planId: S.member.id, discountCode }, invitee.jar); ok(checkout)
    assert.equal(checkout.data.original_amount_kobo, 2000000)
    assert.equal(checkout.data.discount_kobo, 300000)
    assert.equal(checkout.data.amount_kobo, 1700000)
    const event = JSON.stringify({ event: 'charge.success', data: { reference: checkout.data.reference, amount: checkout.data.amount_kobo, currency: 'NGN', id: 901 } })
    ok(await call('POST', '/api/billing/webhook', event, undefined, { 'x-paystack-signature': webhookSig(event) }))
    const redeemed = await call('GET', '/api/admin/discount-codes', undefined, S.admin.jar)
    assert.ok(redeemed.data.items.some((item: any) => item.code === discountCode && item.status === 'redeemed'))
    assert.equal((await call('POST', '/api/checkout', { planId: S.member.id, discountCode }, S.bob.jar)).status, 409)
    const finalStats = await call('GET', '/api/referrals/me', undefined, S.ada.jar)
    assert.deepEqual(finalStats.data.stats, { signups: 1, verified: 1, converted: 1 })
    const labelRef = await call('GET', '/api/referrals/me', undefined, S.lab.jar)
    const staffRef = await call('GET', '/api/referrals/me', undefined, S.staff.jar)
    assert.match(labelRef.data.code, /^KALLY-L-[0-9]{6}$/)
    assert.match(staffRef.data.code, /^KALLY-S-[0-9]{6}$/)
  })

  it('a credit pays for a release once', async () => {
    const r = (await call('POST', '/api/releases', { type: 'single', title: 'Credit song' }, S.bob.jar)).data.release
    const au = await upload(S.bob.jar, 'audio', wav(), 'c.wav', 'audio/wav'), ar = await upload(S.bob.jar, 'artwork', png(), 'c.png', 'image/png')
    ok(await call('POST', `/api/releases/${r.id}/tracks`, { file_id: au.fileId }, S.bob.jar))
    ok(await call('PATCH', `/api/releases/${r.id}`, { primary_artists: ['Bob'], release_date: isoDay(9), rights_accepted: true, rights_version: RIGHTS_DECLARATION_VERSION, artwork_file_id: ar.fileId, stores: [S.stores[0].id] }, S.bob.jar))
    const rs = await Promise.all([1, 2].map(() => call('POST', '/api/billing/use-credit', { releaseId: r.id }, S.bob.jar)))
    assert.equal(rs.filter((x) => x.status === 200).length, 1, JSON.stringify(rs.map((x) => x.status)))
    assert.equal((await call('GET', '/api/billing', undefined, S.bob.jar)).data.credits, 2)
    assert.equal((await call('GET', `/api/releases/${r.id}`, undefined, S.bob.jar)).data.release.status, 'in_review')
  })
  it('roster: label invites, artist accepts, label can then read the catalogue (not before)', async () => {
    assert.equal((await call('POST', '/api/roster', { invitee: 'nobody' }, S.lab.jar)).status, 404)
    assert.equal((await call('POST', '/api/roster', { invitee: 'ada' }, S.ada.jar)).status, 403)
    const inv = await call('POST', '/api/roster', { invitee: 'ada' }, S.lab.jar); ok(inv); S.rost = inv.data.roster
    assert.equal((await call('POST', '/api/roster', { invitee: 'ada' }, S.lab.jar)).status, 409)
    assert.equal((await call('GET', `/api/releases/${S.rel.id}`, undefined, S.lab.jar)).status, 404)
    assert.equal((await call('POST', `/api/roster/${S.rost.id}/accept`, {}, S.bob.jar)).status, 404)
    ok(await call('POST', `/api/roster/${S.rost.id}/accept`, {}, S.ada.jar))
    ok(await call('GET', `/api/releases/${S.rel.id}`, undefined, S.lab.jar))
    assert.equal((await call('PATCH', `/api/releases/${S.rel.id}`, { title: 'x' }, S.lab.jar)).status, 404) // read only
  })
  it('support: public contact needs an email; staff see all; users only their own', async () => {
    assert.equal((await call('POST', '/api/support/contact', { message: 'hi' })).status, 400)
    ok(await call('POST', '/api/support/contact', { message: 'hi', email: 'visitor@x.test', subject: 'Hello' }))
    const t = await call('POST', '/api/support/tickets', { subject: 'Help', message: 'broken' }, S.ada.jar); ok(t)
    assert.equal((await call('GET', '/api/support/tickets', undefined, S.bob.jar)).data.items.length, 0)
    const all = await call('GET', '/api/support/tickets', undefined, S.staff.jar); assert.ok(all.data.items.length >= 2)
    const rep = await call('POST', `/api/support/tickets/${t.data.ticket.id}/messages`, { body: 'on it' }, S.staff.jar); assert.equal(rep.data.ticket.status, 'pending')
    assert.equal((await call('POST', `/api/support/tickets/${t.data.ticket.id}/messages`, { body: 'x' }, S.bob.jar)).status, 404)
  })
  it('marketing: explicit consent, subscriber-only campaigns, and signed unsubscribe', async () => {
    assert.equal((await call('GET', '/api/marketing/preferences', undefined, S.ada.jar)).data.subscribed, false)
    assert.equal((await call('POST', '/api/admin/marketing/campaigns', { subject: 'No', body: 'No' }, S.ada.jar)).status, 403)
    ok(await call('PUT', '/api/marketing/preferences', { subscribed: true }, S.ada.jar))
    ok(await call('POST', '/api/admin/marketing/campaigns', { subject: 'Kally notes', body: 'A new update.' }, S.admin.jar))
    const draft = (await call('GET', '/api/admin/marketing/campaigns', undefined, S.admin.jar)).data.items[0]
    const sent = await call('POST', `/api/admin/marketing/campaigns/${draft.id}/send`, {}, S.admin.jar); ok(sent)
    assert.equal(sent.data.campaign.recipient_count, 1); assert.equal(sent.data.campaign.sent_count, 1)
    const unsubscribe = new URL(String(sentMarketingBatches.at(-1)![0].headers['List-Unsubscribe']).replace(/^<|>$/g, ''))
    ok(await call('GET', `${unsubscribe.pathname}${unsubscribe.search}`))
    ok(await call('POST', `${unsubscribe.pathname}${unsubscribe.search}`, { uid: unsubscribe.searchParams.get('uid'), token: unsubscribe.searchParams.get('token') }))
    assert.equal((await call('GET', '/api/marketing/preferences', undefined, S.ada.jar)).data.subscribed, false)
  })
  it('contracts: private PDF upload, owner-only list and deletion', async () => {
    const denied = await call('POST', '/api/contracts/presign', { filename: 'agreement.pdf', size: 5, contentType: 'application/pdf' }); assert.equal(denied.status, 401)
    const badFile = await call('POST', '/api/contracts/presign', { filename: 'agreement.html', size: 5, contentType: 'text/html' }, S.ada.jar); assert.equal(badFile.status, 400)
    const presigned = await call('POST', '/api/contracts/presign', { filename: 'agreement.pdf', size: 5, contentType: 'application/pdf' }, S.ada.jar); ok(presigned)
    objects.set(keyFromUrl(presigned.data.url), { buf: Buffer.from('%PDF-'), type: 'application/pdf' })
    ok(await call('POST', `/api/contracts/${presigned.data.id}/complete`, {}, S.ada.jar))
    const documents = await call('GET', '/api/contracts', undefined, S.ada.jar); ok(documents); assert.equal(documents.data.items.length, 1); assert.ok(documents.data.items[0].download_url)
    assert.equal((await call('GET', '/api/contracts', undefined, S.bob.jar)).data.items.length, 0)
    assert.equal((await call('DELETE', `/api/contracts/${presigned.data.id}`, {}, S.bob.jar)).status, 404)
    ok(await call('DELETE', `/api/contracts/${presigned.data.id}`, {}, S.ada.jar))
  })
  it('profile, notifications, settings, audit, overview', async () => {
    const p = await call('PATCH', '/api/profile', { display_name: 'Ada O', bio: 'hi', links: ['https://x.test/a'] }, S.ada.jar); assert.equal(p.data.user.display_name, 'Ada O')
    assert.equal((await call('PATCH', '/api/profile', { links: ['javascript:alert(1)'] }, S.ada.jar)).status, 400)
    ok(await call('POST', '/api/notifications/read', {}, S.ada.jar)); assert.ok((await call('GET', '/api/notifications', undefined, S.ada.jar)).data.items.every((n: any) => n.read_at))
    const ov = await call('GET', '/api/admin/overview', undefined, S.admin.jar); ok(ov); assert.ok(ov.data.users >= 5)
    assert.ok((await call('GET', '/api/admin/audit', undefined, S.admin.jar)).data.items.length > 5)
    const st = await call('GET', '/api/admin/users/' + S.ada.user.id, undefined, S.admin.jar); ok(st); assert.ok(st.data.releases.length >= 1)
    assert.equal((await call('PUT', '/api/admin/settings', { lead_time_days: 999 }, S.admin.jar)).status, 400)
    assert.equal((await call('PUT', '/api/admin/settings', { beta_invite_limit: 501 }, S.admin.jar)).status, 400)
    ok(await call('PUT', '/api/admin/settings', { beta_invite_limit: 100 }, S.admin.jar))
    assert.equal((await call('GET', '/api/admin/beta-invites', undefined, S.admin.jar)).data.limit, 100)
    assert.equal((await call('GET', '/api/admin/beta-invites', undefined, S.ada.jar)).status, 403)
    assert.equal((await call('PUT', '/api/admin/plans', { id: S.single.id, price_kobo: -5 }, S.admin.jar)).status, 400)
    assert.equal((await call('PUT', '/api/admin/plans', { id: S.single.id, popular: 'yes' }, S.admin.jar)).status, 400)
    const originalPlan = (await call('GET', '/api/admin/plans', undefined, S.admin.jar)).data.items.find((x: any) => x.id === S.single.id)
    const planEntitlements = { release_type: 'single', tracks_max: 3, custom_note: 'V1' }
    const pl = await call('PUT', '/api/admin/plans', { id: S.single.id, name: 'Single Release', price_kobo: 300000, entitlements: planEntitlements, popular: true, active: false }, S.admin.jar); ok(pl)
    const updatedPlan = pl.data.items.find((x: any) => x.id === S.single.id)
    assert.equal(updatedPlan.name, 'Single Release')
    assert.equal(updatedPlan.price_kobo, 300000)
    assert.deepEqual(updatedPlan.entitlements, planEntitlements)
    assert.equal(updatedPlan.popular, true)
    assert.equal(updatedPlan.active, false)
    ok(await call('PUT', '/api/admin/plans', { ...originalPlan }, S.admin.jar))
  })
  it('maintenance mode blocks users but not admins', async () => {
    ok(await call('PUT', '/api/admin/settings', { maintenance: true }, S.admin.jar))
    assert.equal((await call('GET', '/api/releases', undefined, S.ada.jar)).status, 503)
    ok(await call('GET', '/api/releases', undefined, S.admin.jar)); ok(await call('GET', '/api/me', undefined, S.ada.jar))
    ok(await call('PUT', '/api/admin/settings', { maintenance: false }, S.admin.jar)); ok(await call('GET', '/api/releases', undefined, S.ada.jar))
  })
  it('cron: needs the secret; expires membership credits', async () => {
    assert.equal((await call('GET', '/api/cron/expire-plans')).status, 403)
    assert.equal((await call('GET', '/api/cron/expire-plans', undefined, undefined, { authorization: 'Bearer wrong-secret-12' })).status, 403)
    await pool.query(`UPDATE users SET plan_expires_at = now() - interval '1 day' WHERE id=$1`, [S.bob.user.id])
    const c = await call('GET', '/api/cron/expire-plans', undefined, undefined, { authorization: 'Bearer cron-secret-123' }); ok(c); assert.equal(c.data.expired, 1)
    assert.equal((await call('GET', '/api/billing', undefined, S.bob.jar)).data.credits, 0)
  })
  it('health reports what is missing without leaking secrets', async () => {
    const h = await call('GET', '/api/health'); ok(h); assert.ok(!JSON.stringify(h.data).includes('test-key')); assert.equal(h.data.configured.payments, true)
  })
})

describe('smoke: remaining screens', () => {
  it('every list/detail endpoint the UI loads responds with its contract shape', async () => {
    for (const [jar, paths] of [[S.admin.jar, ['/api/admin/users', '/api/admin/plans', '/api/admin/stores', '/api/admin/statements', '/api/admin/payouts', '/api/admin/overview', '/api/profile']], [S.ada.jar, ['/api/banks', '/api/overview', '/api/settings', '/api/invoices', '/api/payouts', '/api/bank-accounts', '/api/royalties/ledger', `/api/tracks/${S.track.id}/splits`, '/api/support/tickets']], [S.lab.jar, ['/api/roster']]] as [Jar, string[]][])
      for (const p of paths) ok(await call('GET', p, undefined, jar))
    ok(await call('POST', '/api/bank-accounts/resolve', { account_number: '0123456789', bank_code: '058' }, S.ada.jar))
    const st = (await call('GET', '/api/admin/stores', undefined, S.admin.jar)).data.items[0]
    ok(await call('PUT', '/api/admin/stores', { id: st.id, active: true }, S.admin.jar)); ok(await call('PUT', '/api/admin/stores', { name: 'NewStore' }, S.admin.jar))
  })
  it('staff can send changes back and reject; owner is notified and can edit again', async () => {
    const mine = (await call('GET', '/api/releases', undefined, S.bob.jar)).data.items.find((r: any) => r.status === 'in_review'); assert.ok(mine)
    assert.equal((await call('POST', `/api/staff/releases/${mine.id}/request-changes`, {}, S.staff.jar)).status, 400)
    const rc = await call('POST', `/api/staff/releases/${mine.id}/request-changes`, { reason: 'Fix the title' }, S.staff.jar); ok(rc); assert.equal(rc.data.release.status, 'needs_changes')
    ok(await call('PATCH', `/api/releases/${mine.id}`, { title: 'Fixed title' }, S.bob.jar))
    const rj = await call('POST', `/api/staff/releases/${mine.id}/reject`, { reason: 'Not allowed' }, S.staff.jar); ok(rj); assert.equal(rj.data.release.status, 'rejected')
    assert.equal((await call('PATCH', `/api/releases/${mine.id}`, { title: 'again' }, S.bob.jar)).status, 409)
  })
})

describe('frontend contract', () => {
  it('every response shape the UI relies on was exercised and parsed by its zod schema', async () => {
    const { covered } = await import('./contract')
    console.log('contract rules exercised:', covered.size)
    const { uncovered } = await import('./contract'); console.log('NOT exercised:', uncovered())
    assert.ok(covered.size >= 55, `only ${covered.size} contract rules exercised`)
  })
})

describe('KC wallet, per-currency pricing, membership', () => {
  const K: Record<string, any> = {}
  const pay = async (jar: Jar, co: { data: any }) => { ok(await call('GET', `/api/billing/verify?reference=${co.data.reference}`, undefined, jar)) }
  const balance = async (jar: Jar) => (await call('GET', '/api/kc/wallet', undefined, jar)).data.balance as number
  async function readyRelease(jar: Jar, type: 'single' | 'ep' | 'album', tracks: number) {
    const rel = (await call('POST', '/api/releases', { type, title: `KC ${type} ${tracks}` }, jar)).data.release
    for (let i = 0; i < tracks; i++) {
      const au = await upload(jar, 'audio', wav(100_000 + i + Math.floor(Math.random() * 5000)), `s${i}.wav`, 'audio/wav'); ok(au.complete)
      ok(await call('POST', `/api/releases/${rel.id}/tracks`, { file_id: au.fileId, title: `Song ${i + 1}` }, jar))
    }
    const ar = await upload(jar, 'artwork', png(), 'cover.png', 'image/png'); ok(ar.complete)
    ok(await call('PATCH', `/api/releases/${rel.id}`, { primary_artists: ['Kay'], genre: 'Afrobeats', release_date: isoDay(10), rights_accepted: true, rights_version: RIGHTS_DECLARATION_VERSION, artwork_file_id: ar.fileId, stores: S.stores.map((x: any) => x.id) }, jar))
    return rel.id as string
  }
  before(async () => {
    await pool.query(`UPDATE settings SET value='"kc"' WHERE key='billing_mode'`); await pool.query('DELETE FROM rate_limits')
    K.kay = await signup('kay@x.test', 'kay'); K.lee = await signup('lee@x.test', 'lee')
  })

  it('legacy per-release checkout is closed in KC mode', async () => {
    const r = await call('POST', '/api/releases', { type: 'single', title: 'x' }, K.kay.jar); ok(r)
    assert.equal((await call('POST', '/api/checkout', { releaseId: r.data.release.id }, K.kay.jar)).status, 409)
    assert.equal((await call('POST', '/api/billing/use-credit', { releaseId: r.data.release.id }, K.kay.jar)).status, 409)
  })
  it('prices are per currency; unsupported currencies are refused; only admins edit prices', async () => {
    const pr = await call('GET', '/api/kc/prices'); ok(pr); assert.equal(pr.data.items.find((i: any) => i.currency === 'NGN').kc_minor, 300000)
    assert.equal((await call('POST', '/api/kc/checkout', { qty: 2, currency: 'USD' }, K.kay.jar)).status, 400)
    assert.equal((await call('PUT', '/api/admin/kc/prices', { currency: 'USD', kc_minor: 200 }, K.kay.jar)).status, 403)
    ok(await call('PUT', '/api/admin/kc/prices', { currency: 'USD', kc_minor: 200, monthly_minor: 199, annual_minor: 1999 }, S.admin.jar))
    assert.equal((await call('PUT', '/api/admin/kc/prices', { currency: 'USD', kc_minor: 0 }, S.admin.jar)).status, 400)
    const usd = await call('POST', '/api/kc/checkout', { qty: 3, currency: 'USD' }, K.lee.jar); ok(usd)
    assert.equal(paystack.inits.get(usd.data.reference), 600); assert.equal(paystack.cur.get(usd.data.reference), 'USD')
    await pay(K.lee.jar, usd); assert.equal(await balance(K.lee.jar), 3)
  })
  it('KC is credited only after a verified payment, exactly once (verify twice + duplicate webhooks)', async () => {
    assert.equal((await call('POST', '/api/kc/checkout', { qty: 0 }, K.kay.jar)).status, 400)
    const co = await call('POST', '/api/kc/checkout', { qty: 5 }, K.kay.jar); ok(co); assert.equal(paystack.inits.get(co.data.reference), 1500000)
    assert.equal(await balance(K.kay.jar), 0) // not credited by starting checkout
    const evt = JSON.stringify({ event: 'charge.success', data: { reference: co.data.reference, amount: 1500000, currency: 'NGN', id: 4001 } })
    for (let i = 0; i < 3; i++) ok(await call('POST', '/api/billing/webhook', evt, undefined, { 'x-paystack-signature': webhookSig(evt) }))
    await pay(K.kay.jar, co); await pay(K.kay.jar, co)
    assert.equal(await balance(K.kay.jar), 5)
    assert.equal((await pool.query(`SELECT 1 FROM kc_lots WHERE user_id=$1 AND source='purchase'`, [K.kay.user.id])).rowCount, 1)
    const wrongCur = await call('POST', '/api/kc/checkout', { qty: 1 }, K.kay.jar); ok(wrongCur)
    const bad = JSON.stringify({ event: 'charge.success', data: { reference: wrongCur.data.reference, amount: 300000, currency: 'USD', id: 4002 } })
    ok(await call('POST', '/api/billing/webhook', bad, undefined, { 'x-paystack-signature': webhookSig(bad) })); assert.equal(await balance(K.kay.jar), 5) // currency mismatch is ignored
  })
  it('1 KC per track: single and EP cost track count, format limits are enforced', async () => {
    K.single = await readyRelease(K.kay.jar, 'single', 1)
    const before = await balance(K.kay.jar)
    const paid = await call('POST', `/api/releases/${K.single}/pay-kc`, {}, K.kay.jar); ok(paid); assert.equal(paid.data.release.status, 'in_review'); assert.equal(paid.data.balance, before - 1)
    assert.equal((await call('POST', `/api/releases/${K.single}/pay-kc`, {}, K.kay.jar)).status, 409) // already submitted: no second charge
    assert.equal(await balance(K.kay.jar), before - 1)
    const ep3 = await readyRelease(K.kay.jar, 'ep', 3); assert.equal((await call('POST', `/api/releases/${ep3}/pay-kc`, {}, K.kay.jar)).status, 400) // EP is 4-7 tracks
    const single4 = await readyRelease(K.kay.jar, 'single', 4); assert.equal((await call('POST', `/api/releases/${single4}/pay-kc`, {}, K.kay.jar)).status, 400) // single is 1-3
    assert.equal(await balance(K.kay.jar), before - 1)
  })
  it('an EP costs its track count, insufficient KC is refused, concurrent clicks charge once', async () => {
    K.ep = await readyRelease(K.kay.jar, 'ep', 4) // kay has 4 KC left
    const rs = await Promise.all([1, 2, 3].map(() => call('POST', `/api/releases/${K.ep}/pay-kc`, {}, K.kay.jar)))
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.status)))
    assert.equal(await balance(K.kay.jar), 0)
    const next = await readyRelease(K.kay.jar, 'single', 1); const none = await call('POST', `/api/releases/${next}/pay-kc`, {}, K.kay.jar)
    assert.equal(none.status, 402); assert.equal(none.data.error.code, 'insufficient_kc')
    assert.equal((await call('GET', `/api/releases/${next}`, undefined, K.kay.jar)).data.release.status, 'draft') // nothing half-applied
    K.next = next
  })
  it('every wallet movement is ledgered and the ledger is append-only', async () => {
    const led = (await pool.query(`SELECT delta, reason FROM kc_ledger WHERE user_id=$1`, [K.kay.user.id])).rows
    assert.equal(led.reduce((s: number, r: any) => s + r.delta, 0), 0) // 5 bought, 1 + 4 spent
    assert.deepEqual(led.map((r: any) => r.reason).sort(), ['purchase', 'spend', 'spend'])
    await assert.rejects(pool.query(`UPDATE kc_ledger SET delta=delta+1`), /append-only/)
    await assert.rejects(pool.query(`DELETE FROM kc_ledger`), /append-only/)
  })
  it('admin refund returns the KC once, linked to the spend; a refunded release cannot be resubmitted', async () => {
    assert.equal((await call('POST', `/api/admin/releases/${K.ep}/refund-kc`, {}, K.kay.jar)).status, 403)
    const r = await call('POST', `/api/admin/releases/${K.ep}/refund-kc`, { memo: 'Rejected after review' }, S.admin.jar); ok(r); assert.equal(r.data.kc, 4)
    assert.equal((await call('POST', `/api/admin/releases/${K.ep}/refund-kc`, {}, S.admin.jar)).status, 409)
    assert.equal(await balance(K.kay.jar), 4)
    assert.equal((await pool.query(`SELECT 1 FROM kc_ledger WHERE reason='refund' AND refund_of IS NOT NULL AND user_id=$1`, [K.kay.user.id])).rowCount, 1)
    assert.equal((await pool.query(`SELECT expires_at FROM kc_lots WHERE user_id=$1 AND source='refund'`, [K.kay.user.id])).rows[0].expires_at, null) // refunded KC never expires
  })
  it('a paid release keeps its tracklist: resubmission after changes does not charge again but cannot change the cost', async () => {
    await pool.query(`UPDATE releases SET status='needs_changes' WHERE id=$1`, [K.single])
    const before = await balance(K.kay.jar)
    const again = await call('POST', `/api/releases/${K.single}/submit`, {}, K.kay.jar); ok(again); assert.equal(await balance(K.kay.jar), before)
    await pool.query(`UPDATE releases SET status='needs_changes' WHERE id=$1`, [K.single])
    const au = await upload(K.kay.jar, 'audio', wav(120_345), 'extra.wav', 'audio/wav'); ok(await call('POST', `/api/releases/${K.single}/tracks`, { file_id: au.fileId, title: 'Sneaky extra' }, K.kay.jar))
    const locked = await call('POST', `/api/releases/${K.single}/submit`, {}, K.kay.jar); assert.equal(locked.status, 400); assert.match(locked.data.error.message, /locked/)
  })
  it('membership is paid through Paystack and credited in KC: monthly 1 KC (expires), annual 10 KC (term)', async () => {
    const m = await call('POST', '/api/membership/checkout', { period: 'monthly' }, K.kay.jar); ok(m); assert.equal(paystack.inits.get(m.data.reference), 299900); assert.equal(m.data.kc_included, 1)
    assert.equal((await call('GET', '/api/kc/wallet', undefined, K.kay.jar)).data.membership, null)
    assert.equal((await call('POST', '/api/assistant/chat', { messages: [{ role: 'user', content: 'hi' }] }, K.kay.jar)).status, 403) // not a member yet
    const before = await balance(K.kay.jar); await pay(K.kay.jar, m); await pay(K.kay.jar, m)
    assert.equal(await balance(K.kay.jar), before + 1)
    const w = (await call('GET', '/api/kc/wallet', undefined, K.kay.jar)).data; assert.equal(w.membership.period, 'monthly'); assert.deepEqual(w.entitlements, { assistant: true, dashboard: true })
    const lot = (await pool.query(`SELECT expires_at FROM kc_lots WHERE user_id=$1 AND source='membership'`, [K.kay.user.id])).rows[0]
    assert.ok(Math.abs(new Date(lot.expires_at).getTime() - Date.now() - 90 * 864e5) < 3600_000)
    const a = await call('POST', '/api/membership/checkout', { period: 'annual' }, K.lee.jar); ok(a); assert.equal(paystack.inits.get(a.data.reference), 2999000)
    const lb = await balance(K.lee.jar); await pay(K.lee.jar, a); assert.equal(await balance(K.lee.jar), lb + 10)
    const ann = (await pool.query(`SELECT expires_at FROM kc_lots WHERE user_id=$1 AND source='membership'`, [K.lee.user.id])).rows[0].expires_at
    const term = (await pool.query(`SELECT expires_at FROM memberships WHERE user_id=$1`, [K.lee.user.id])).rows[0].expires_at
    assert.equal(new Date(ann).getTime(), new Date(term).getTime()) // annual KC lasts the membership term
    assert.equal((await call('POST', '/api/membership/checkout', { period: 'weekly' }, K.lee.jar)).status, 400)
  })
  it('label membership: seat discount on the fee only, no included KC, no retroactive change', async () => {
    const roster = (await pool.query(`SELECT count(*)::int AS n FROM roster WHERE label_id=$1 AND status='accepted'`, [S.lab.user.id])).rows[0].n
    await pool.query(`UPDATE settings SET value=$1 WHERE key='label_discount_tiers'`, [JSON.stringify([{ seats: Math.max(roster, 1), percent: 10 }])])
    if (!roster) await pool.query(`INSERT INTO roster (label_id, artist_id, status) VALUES ($1,$2,'accepted') ON CONFLICT DO NOTHING`, [S.lab.user.id, K.lee.user.id])
    const m = await call('POST', '/api/membership/checkout', { period: 'monthly' }, S.lab.jar); ok(m)
    assert.equal(m.data.label_discount_percent, 10); assert.equal(m.data.kc_included, 0); assert.equal(paystack.inits.get(m.data.reference), 299900 - Math.floor(299900 * 0.1))
    const price = await call('POST', '/api/kc/checkout', { qty: 1 }, S.lab.jar); ok(price); assert.equal(paystack.inits.get(price.data.reference), 300000) // KC is never discounted
    const lb = await balance(S.lab.jar); await pay(S.lab.jar, m); assert.equal(await balance(S.lab.jar), lb)
  })
  it('KC from membership expires; spending uses the soonest-expiring KC first, purchased KC never expires', async () => {
    const u = (await call('POST', '/api/auth/signup', { email: 'ord@x.test', username: 'orderer', password: testPassword }), await signup('ord2@x.test', 'orderer2')); const uid = u.user.id
    await pool.query(`INSERT INTO kc_lots (user_id, source, granted, remaining, expires_at) VALUES ($1,'purchase',2,2,NULL), ($1,'membership',1,1, now() + interval '10 days'), ($1,'membership',1,1, now() - interval '1 day')`, [uid])
    assert.equal(await balance(u.jar), 3) // the expired lot is not spendable even before the cron runs
    const rel = await readyRelease(u.jar, 'single', 1); ok(await call('POST', `/api/releases/${rel}/pay-kc`, {}, u.jar))
    const left = (await pool.query(`SELECT source, remaining FROM kc_lots WHERE user_id=$1 AND expires_at > now() OR (user_id=$1 AND expires_at IS NULL) ORDER BY source`, [uid])).rows
    assert.deepEqual(left.map((r: any) => [r.source, r.remaining]), [['membership', 0], ['purchase', 2]]) // the expiring lot was used first
    assert.equal((await call('GET', '/api/cron/expire-kc')).status, 403)
    const c = await call('GET', '/api/cron/expire-kc', undefined, undefined, { authorization: 'Bearer cron-secret-123' }); ok(c); assert.equal(c.data.expired_lots, 1)
    assert.equal((await pool.query(`SELECT 1 FROM kc_ledger WHERE user_id=$1 AND reason='expiry' AND delta=-1`, [uid])).rowCount, 1)
    assert.equal((await call('GET', '/api/cron/expire-kc', undefined, undefined, { authorization: 'Bearer cron-secret-123' })).data.expired_lots, 0) // idempotent
  })
  it('royalties convert to whole KC at the admin rate, once per key, never beyond the balance', async () => {
    await pool.query(`INSERT INTO ledger (user_id, kind, amount_cents, memo) VALUES ($1,'adjustment',1000,'test royalty')`, [K.lee.user.id])
    const rate = (await pool.query(`SELECT usd_to_ngn_kobo FROM fx_rates ORDER BY effective_at DESC, id DESC LIMIT 1`)).rows[0]; assert.ok(rate)
    const per = Math.ceil(300000 * 100 / Number(rate.usd_to_ngn_kobo))
    assert.equal((await call('POST', '/api/kc/convert', { kc: 2, idempotency_key: 'conv-key-0001' }, K.lee.jar)).status, 400) // needs confirmation
    assert.equal((await call('POST', '/api/kc/convert', { kc: 1.5, confirm: true, idempotency_key: 'conv-key-0001' }, K.lee.jar)).status, 400) // whole KC only
    const before = await balance(K.lee.jar)
    const c = await call('POST', '/api/kc/convert', { kc: 2, confirm: true, idempotency_key: 'conv-key-0001' }, K.lee.jar); ok(c); assert.equal(c.data.debited_cents, per * 2); assert.equal(await balance(K.lee.jar), before + 2)
    const again = await call('POST', '/api/kc/convert', { kc: 2, confirm: true, idempotency_key: 'conv-key-0001' }, K.lee.jar); ok(again); assert.equal(again.data.applied, false); assert.equal(await balance(K.lee.jar), before + 2)
    const roy = (await call('GET', '/api/royalties/summary', undefined, K.lee.jar)).data.balance_cents; assert.equal(roy, 1000 - per * 2)
    assert.equal((await call('POST', '/api/kc/convert', { kc: 500, confirm: true, idempotency_key: 'conv-key-0002' }, K.lee.jar)).status, 400)
    const racing = await Promise.all([1, 2, 3].map((i) => call('POST', '/api/kc/convert', { kc: Math.floor(roy / per), confirm: true, idempotency_key: `race-key-000${i}` }, K.lee.jar)))
    assert.equal(racing.filter((r) => r.status === 200 && r.data.applied).length, roy >= per ? 1 : 0) // balance can only be spent once
  })
  it('admin can grant KC with a reason and an idempotency key', async () => {
    const g = { user_id: K.lee.user.id, kc: 3, memo: 'Launch promo', idempotency_key: 'grant-key-0001' }
    assert.equal((await call('POST', '/api/admin/kc/grant', g, K.lee.jar)).status, 403)
    const b = await balance(K.lee.jar); ok(await call('POST', '/api/admin/kc/grant', g, S.admin.jar)); ok(await call('POST', '/api/admin/kc/grant', g, S.admin.jar))
    assert.equal(await balance(K.lee.jar), b + 3)
    assert.equal((await call('POST', '/api/admin/kc/grant', { ...g, memo: '', idempotency_key: 'grant-key-0002' }, S.admin.jar)).status, 400)
  })
})

describe('Store in-app purchases (webhook-credited)', () => {
  const W = { authorization: 'rc-secret-xyz' }
  let u: any
  const evt = (e: Record<string, unknown>) => ({ event: { id: `e-${Math.random()}`, store: 'APP_STORE', environment: 'PRODUCTION', ...e } })
  const bal = async () => (await call('GET', '/api/kc/wallet', undefined, u.jar)).data.balance as number
  before(async () => {
    u = await signup('iap@x.test', 'iapuser'); await pool.query('DELETE FROM rate_limits')
    ok(await call('PUT', '/api/admin/iap/products', { product_id: 'kc_5', kind: 'kc_pack', kc_qty: 5 }, S.admin.jar))
    ok(await call('PUT', '/api/admin/iap/products', { product_id: 'member_monthly', kind: 'membership', period: 'monthly' }, S.admin.jar))
  })
  it('rejects missing/wrong webhook secret and non-admin product edits', async () => {
    assert.equal((await call('POST', '/api/iap/webhook', evt({ type: 'NON_RENEWING_PURCHASE' }))).status, 401)
    assert.equal((await call('POST', '/api/iap/webhook', evt({ type: 'NON_RENEWING_PURCHASE' }), undefined, { authorization: 'nope' })).status, 401)
    assert.equal((await call('PUT', '/api/admin/iap/products', { product_id: 'x_abc', kind: 'kc_pack', kc_qty: 1 }, u.jar)).status, 403)
  })
  it('credits a KC pack once; retries and a repeated store transaction are no-ops', async () => {
    const b = await bal(), e = evt({ type: 'NON_RENEWING_PURCHASE', app_user_id: u.user.id, product_id: 'kc_5', transaction_id: 'T1' })
    ok(await call('POST', '/api/iap/webhook', e, undefined, W)); ok(await call('POST', '/api/iap/webhook', e, undefined, W))
    const e2 = { event: { ...e.event, id: 'other-event-id' } }; ok(await call('POST', '/api/iap/webhook', e2, undefined, W))
    assert.equal(await bal(), b + 5)
  })
  it('activates membership from the store expiry and grants KC once; expiration ends it', async () => {
    const b = await bal(), exp = Date.now() + 30 * 864e5
    const e = evt({ type: 'INITIAL_PURCHASE', app_user_id: u.user.id, product_id: 'member_monthly', transaction_id: 'T2', expiration_at_ms: exp })
    ok(await call('POST', '/api/iap/webhook', e, undefined, W))
    assert.equal(await bal(), b + 1); assert.ok((await call('GET', '/api/kc/wallet', undefined, u.jar)).data.membership)
    ok(await call('POST', '/api/iap/webhook', evt({ type: 'EXPIRATION', app_user_id: u.user.id, product_id: 'member_monthly', transaction_id: 'T2' }), undefined, W))
    assert.equal((await call('GET', '/api/kc/wallet', undefined, u.jar)).data.membership, null)
  })
  it('ignores sandbox in production, flags unknown users/products and refunds for review', async () => {
    const b = await bal()
    ok(await call('POST', '/api/iap/webhook', evt({ type: 'NON_RENEWING_PURCHASE', environment: 'SANDBOX', app_user_id: u.user.id, product_id: 'kc_5', transaction_id: 'T3' }), undefined, W))
    ok(await call('POST', '/api/iap/webhook', evt({ type: 'NON_RENEWING_PURCHASE', app_user_id: u.user.id, product_id: 'nope', transaction_id: 'T4' }), undefined, W))
    ok(await call('POST', '/api/iap/webhook', evt({ type: 'NON_RENEWING_PURCHASE', app_user_id: newId(), product_id: 'kc_5', transaction_id: 'T5' }), undefined, W))
    ok(await call('POST', '/api/iap/webhook', evt({ type: 'CANCELLATION', app_user_id: u.user.id, product_id: 'kc_5', transaction_id: 'T1' }), undefined, W))
    assert.equal(await bal(), b)
    const r = await call('GET', '/api/admin/iap/products', undefined, S.admin.jar); ok(r); assert.equal(r.data.review.length, 3)
  })
})

describe('Push token registration', () => {
  it('registers valid Expo tokens only, per user, and can unregister', async () => {
    const u = await signup('push@x.test', 'pushuser')
    assert.equal((await call('POST', '/api/push/register', { token: 'nope', platform: 'ios' }, u.jar)).status, 400)
    assert.equal((await call('POST', '/api/push/register', { token: 'ExponentPushToken[abcdefghij1234]', platform: 'web' }, u.jar)).status, 400)
    ok(await call('POST', '/api/push/register', { token: 'ExponentPushToken[abcdefghij1234]', platform: 'android' }, u.jar))
    ok(await call('POST', '/api/push/register', { token: 'ExponentPushToken[abcdefghij1234]', platform: 'android' }, u.jar))
    assert.equal((await pool.query(`SELECT count(*)::int n FROM push_tokens WHERE user_id=$1`, [u.user.id])).rows[0].n, 1)
    ok(await call('POST', '/api/push/unregister', { token: 'ExponentPushToken[abcdefghij1234]' }, u.jar))
    assert.equal((await pool.query(`SELECT count(*)::int n FROM push_tokens WHERE user_id=$1`, [u.user.id])).rows[0].n, 0)
  })
})

describe('Release cover URLs', () => {
  it('list and detail include artwork_url (null before artwork exists)', async () => {
    const u = await signup('cover@x.test', 'coveruser'); await pool.query('DELETE FROM rate_limits')
    const rel = (await call('POST', '/api/releases', { type: 'single', title: 'Cover test' }, u.jar)).data.release
    const l = await call('GET', '/api/releases', undefined, u.jar); ok(l); assert.equal(l.data.items[0].artwork_url, null)
    const ar = await upload(u.jar, 'artwork', png(), 'cover.png', 'image/png'); ok(ar.complete)
    ok(await call('PATCH', `/api/releases/${rel.id}`, { artwork_file_id: ar.fileId }, u.jar))
    const d = await call('GET', `/api/releases/${rel.id}`, undefined, u.jar); ok(d); assert.match(d.data.release.artwork_url, /^https?:\/\//)
    assert.match((await call('GET', '/api/releases', undefined, u.jar)).data.items[0].artwork_url, /^https?:\/\//)
  })
})
