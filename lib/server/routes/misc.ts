// Plans/stores catalogue, profile, notifications, support, roster, cron.
import { TOKEN_RE } from '../push'
import { timingSafeEqual } from 'node:crypto'
import { q, q1, tx } from '../db'
import { HttpError, bad, notFound, conflict, forbidden, str, mustUuid, EMAIL_RE, env } from '../http'
import { limit, audit, notify } from '../util'
import { userView, isStaff } from '../views'
import { health, type Route } from '../router'
import { notifySupportTeam, sendSupportEmail } from '../email'

const planView = (p: any) => ({ id: p.id, name: p.name, price_kobo: p.price_kobo, entitlements: p.entitlements ?? {}, popular: p.popular, active: p.active })

async function ticketViews(rows: any[]) {
  if (!rows.length) return []
  const msgs = await q(`SELECT id, ticket_id, author_label, body, created_at FROM ticket_messages WHERE ticket_id = ANY($1) ORDER BY created_at, id`, [rows.map((r) => r.id)])
  return rows.map((t) => ({ id: t.id, user_id: t.user_id, subject: t.subject, status: t.status, messages: msgs.filter((m) => m.ticket_id === t.id).map((m) => ({ id: m.id, author: m.author_label, body: m.body, created_at: m.created_at })) }))
}
async function oneTicket(id: string) { return (await ticketViews(await q(`SELECT * FROM tickets WHERE id=$1`, [id])))[0] }

const rosterView = (r: any) => ({ id: r.id, label_id: r.label_id, artist_id: r.artist_id, status: r.status, label_username: r.label_username, artist_username: r.artist_username, artist_display_name: r.artist_display_name, created_at: r.created_at })
const ROSTER_SQL = `SELECT r.*, l.username AS label_username, a.username AS artist_username, a.display_name AS artist_display_name FROM roster r JOIN users l ON l.id=r.label_id JOIN users a ON a.id=r.artist_id`
const DSP_PROVIDERS = new Set(['spotify', 'apple_music', 'youtube_music', 'deezer', 'tidal', 'amazon_music', 'boomplay', 'audiomack', 'shazam'])
const DSP_HOSTS: Record<string, string[]> = {
  spotify: ['open.spotify.com', 'spotify.com'], apple_music: ['music.apple.com'], youtube_music: ['music.youtube.com'],
  deezer: ['deezer.com'], tidal: ['tidal.com'], amazon_music: ['music.amazon.com'], boomplay: ['boomplay.com'],
  audiomack: ['audiomack.com'], shazam: ['shazam.com'],
}
function validDspUrl(provider: string, value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && DSP_HOSTS[provider]?.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)) === true
  } catch { return false }
}
async function requireArtistProfileAccess(actor: any, artistId: string) {
  const artist = await q1(`SELECT id, role, status, onboarded, username, display_name FROM users WHERE id=$1`, [artistId])
  if (!artist || artist.role !== 'artist' || artist.status !== 'active' || !artist.onboarded) throw notFound('Artist not found.')
  if (actor.role === 'admin' || actor.role === 'staff' || actor.id === artist.id) return artist
  if (actor.role === 'label' && await q1(`SELECT 1 AS x FROM roster WHERE label_id=$1 AND artist_id=$2 AND status='accepted'`, [actor.id, artist.id])) return artist
  throw notFound('Artist not found.')
}

export const routes: Route[] = [
  ['GET', '/api/health', 'public', async () => health()],
  ['GET', '/api/plans', 'optional', async ({ user }) => ({ items: (await q(`SELECT * FROM plans WHERE active OR $1 ORDER BY sort, created_at`, [user?.role === 'admin'])).map(planView) })],
  ['GET', '/api/stores', 'optional', async ({ user }) => ({ items: await q(`SELECT id, name, active FROM stores WHERE active OR $1 ORDER BY name`, [user?.role === 'admin']) })],

  ['GET', '/api/profile', 'user', async ({ user }) => ({ user: await userView(user!) })],
  ['POST', '/api/workspaces', 'user', async ({ user, body, ip }) => {
    if (user!.onboarded) throw conflict('Your workspace is already set up.', 'already_onboarded')
    const name = str(body.name, 80)
    if (name.length < 2) throw bad('Workspace name must be 2–80 characters.', { name: 'invalid' })
    let workspace = await q1(`SELECT id, name, account_type FROM workspaces WHERE owner_id=$1`, [user!.id])
    let created = false
    if (!workspace) {
      workspace = await q1(`INSERT INTO workspaces (owner_id, name) VALUES ($1,$2) ON CONFLICT (owner_id) DO NOTHING RETURNING id, name, account_type`, [user!.id, name])
      created = Boolean(workspace)
      if (!workspace) workspace = await q1(`SELECT id, name, account_type FROM workspaces WHERE owner_id=$1`, [user!.id])
    }
    if (!workspace) throw new HttpError(500, 'internal', 'Workspace could not be created.')
    if (!workspace.account_type && workspace.name !== name) workspace = await q1(`UPDATE workspaces SET name=$2 WHERE id=$1 AND account_type IS NULL RETURNING id, name, account_type`, [workspace.id, name]) ?? workspace
    if (created) await audit(user!.id, 'workspace.created', workspace.id, {}, ip)
    return { workspace }
  }],
  ['PATCH', '/api/profile', 'user', async ({ user, body }) => {
    const sets: string[] = [], vals: unknown[] = [user!.id]
    const add = (c: string, v: unknown) => { vals.push(v); sets.push(`${c}=$${vals.length}`) }
    if (body.display_name !== undefined) add('display_name', str(body.display_name, 80) || null)
    if (body.bio !== undefined) add('bio', str(body.bio, 500) || null)
    if (body.links !== undefined) {
      if (!Array.isArray(body.links) || body.links.length > 5) throw bad('Add up to 5 links.', { links: 'count' })
      const links = body.links.map((l: unknown) => str(l, 300)).filter(Boolean)
      for (const l of links) { let ok = false; try { const u = new URL(l); ok = u.protocol === 'https:' || u.protocol === 'http:' } catch {} if (!ok) throw bad('Links must start with http:// or https://.', { links: 'invalid' }) }
      add('links', JSON.stringify(links))
    }
    if (!sets.length) return { user: await userView(user!) }
    const u = await q1(`UPDATE users SET ${sets.join(', ')} WHERE id=$1 RETURNING *`, vals)
    return { user: await userView(u!) }
  }],

  ['POST', '/api/push/register', 'user', async ({ user, body }) => {
    const token = typeof body.token === 'string' ? body.token : '', platform = body.platform
    if (!TOKEN_RE.test(token) || (platform !== 'ios' && platform !== 'android')) throw bad('Invalid push token.', { token: 'invalid' })
    await limit(`push:${user!.id}`, 30, 3600)
    await q(`INSERT INTO push_tokens (token, user_id, platform) VALUES ($1,$2,$3) ON CONFLICT (token) DO UPDATE SET user_id=$2, platform=$3, last_seen_at=now()`, [token, user!.id, platform])
    return { ok: true }
  }],
  ['POST', '/api/push/unregister', 'user', async ({ user, body }) => {
    if (typeof body.token === 'string') await q(`DELETE FROM push_tokens WHERE token=$1 AND user_id=$2`, [body.token, user!.id])
    return { ok: true }
  }],
  ['GET', '/api/notifications', 'user', async ({ user }) => ({ items: await q(`SELECT id, user_id, title, body, resource_id, read_at, created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [user!.id]) })],
  ['POST', '/api/notifications/read', 'user', async ({ user, body }) => {
    if (body.id !== undefined) await q(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND id=$2 AND read_at IS NULL`, [user!.id, mustUuid(body.id)])
    else await q(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL`, [user!.id])
    return { ok: true }
  }],

  // ── support ──
  ['GET', '/api/support/tickets', 'user', async ({ user }) => ({
    items: await ticketViews(await q(isStaff(user!) ? `SELECT * FROM tickets ORDER BY (status='closed'), created_at DESC LIMIT 200` : `SELECT * FROM tickets WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, isStaff(user!) ? [] : [user!.id])),
  })],
  ['POST', '/api/support/tickets', 'user', async ({ user, body }) => {
    await limit(`tk:${user!.id}`, 10, 3600)
    const subject = str(body.subject, 150), message = str(body.message, 5000)
    if (!subject) throw bad('Add a subject.', { subject: 'required' }); if (!message) throw bad('Describe the problem.', { message: 'required' })
    const id = await tx(async (d) => {
      const t = await d.q1(`INSERT INTO tickets (user_id, subject) VALUES ($1,$2) RETURNING id`, [user!.id, subject])
      await d.q(`INSERT INTO ticket_messages (ticket_id, author_id, author_label, body) VALUES ($1,$2,$3,$4)`, [t!.id, user!.id, user!.username, message])
      return t!.id
    })
    await Promise.allSettled([
      sendSupportEmail(user!.email, subject, 'We received your message. Our team will reply in your Kally support inbox.', id, `support-ticket-${id}-receipt`),
      notifySupportTeam(subject, `New support ticket from @${user!.username}:\n\n${message}`, id, `support-ticket-${id}`),
    ])
    return { ticket: await oneTicket(id) }
  }],
  // Signed-out visitors can write in too, but must leave an email we can answer.
  ['POST', '/api/support/contact', 'optional', async ({ user, body, ip }) => {
    await limit(`ct:${ip}`, 5, 3600)
    const subject = str(body.subject, 150) || 'Contact request', message = str(body.message, 5000)
    const email = user ? null : str(body.email, 254).toLowerCase()
    if (!message) throw bad('Write a message.', { message: 'required' })
    if (!user && !EMAIL_RE.test(email!)) throw bad('Enter an email we can reply to.', { email: 'invalid' })
    const id = await tx(async (d) => {
      const t = await d.q1(`INSERT INTO tickets (user_id, contact_email, subject) VALUES ($1,$2,$3) RETURNING id`, [user?.id ?? null, email, subject])
      await d.q(`INSERT INTO ticket_messages (ticket_id, author_id, author_label, body) VALUES ($1,$2,$3,$4)`, [t!.id, user?.id ?? null, user?.username ?? email, message])
      return t!.id
    })
    await Promise.allSettled([
      sendSupportEmail(user?.email ?? email!, subject, 'We received your message. Our team will follow up by email.', id, `support-ticket-${id}-receipt`),
      notifySupportTeam(subject, `New contact form message from ${user ? `@${user.username}` : email}:\n\n${message}`, id, `support-ticket-${id}`),
    ])
    return { ticket: user ? await oneTicket(id) : { id, user_id: null, subject, status: 'open', messages: [] } }
  }],
  ['POST', '/api/support/tickets/:id/messages', 'user', async ({ user, params, body }) => {
    await limit(`tm:${user!.id}`, 30, 3600)
    const t = await q1(`SELECT * FROM tickets WHERE id=$1`, [mustUuid(params.id)])
    if (!t || (t.user_id !== user!.id && !isStaff(user!))) throw notFound('Ticket not found.')
    const text = str(body.body, 5000); if (!text) throw bad('Write a message.', { body: 'required' })
    if (t.status === 'closed' && !isStaff(user!)) throw conflict('This ticket is closed. Open a new one.', 'closed')
    const staffReply = isStaff(user!) && t.user_id !== user!.id
    const message = await tx(async (d) => {
      const inserted = await d.q1(`INSERT INTO ticket_messages (ticket_id, author_id, author_label, body) VALUES ($1,$2,$3,$4) RETURNING id`, [t.id, user!.id, staffReply ? `${user!.username} (Kally support)` : user!.username, text])
      await d.q(`UPDATE tickets SET status=$2 WHERE id=$1 AND status<>'closed'`, [t.id, staffReply ? 'pending' : 'open'])
      if (staffReply && t.user_id) await notify(t.user_id, 'Support replied', t.subject, t.id, d)
      return inserted
    })
    if (!staffReply) await notifySupportTeam(t.subject, `New reply from @${user!.username}:\n\n${text}`, t.id, `support-message-${message!.id}`).catch(() => null)
    if (staffReply) {
      const recipient = t.user_id
        ? await q1(`SELECT email FROM users WHERE id=$1 AND status='active'`, [t.user_id])
        : t.contact_email ? { email: t.contact_email } : null
      if (recipient) await sendSupportEmail(recipient.email, t.subject, text, t.id, `support-message-${message!.id}`).catch(() => null)
    }
    return { ticket: await oneTicket(t.id) }
  }],
  ['PATCH', '/api/support/tickets/:id', ['staff', 'admin'], async ({ user, params, body, ip }) => {
    if (!['open', 'pending', 'closed'].includes(body.status)) throw bad('Invalid status.', { status: 'invalid' })
    const t = await q1(`UPDATE tickets SET status=$2 WHERE id=$1 RETURNING id`, [mustUuid(params.id), body.status]); if (!t) throw notFound('Ticket not found.')
    await audit(user!.id, 'ticket.status', t.id, { status: body.status }, ip)
    return { ticket: await oneTicket(t.id) }
  }],

  // ── artist DSP identity: a profile is scoped to one verified Kally artist account ──
  ['GET', '/api/artist-dsp-profiles', 'user', async ({ user, query }) => {
    const artistId = mustUuid(query.get('artist_id'))
    const artist = await requireArtistProfileAccess(user!, artistId)
    const items = await q(`SELECT id, artist_id, provider, profile_url, profile_name, created_by, created_at, updated_at FROM artist_dsp_profiles WHERE artist_id=$1 ORDER BY provider`, [artist.id])
    return { items }
  }],
  ['PUT', '/api/artist-dsp-profiles', 'user', async ({ user, body, ip }) => {
    const artistId = mustUuid(body.artist_id)
    const artist = await requireArtistProfileAccess(user!, artistId)
    const provider = typeof body.provider === 'string' ? body.provider : ''
    if (!DSP_PROVIDERS.has(provider)) throw bad('Choose a supported music platform.', { provider: 'invalid' })
    const profileUrl = str(body.profile_url, 500), profileName = str(body.profile_name, 160)
    if (!validDspUrl(provider, profileUrl)) throw bad('Use a secure profile URL from the selected platform.', { profile_url: 'invalid' })
    if (!profileName) throw bad('Add the artist name shown on this platform.', { profile_name: 'required' })
    const profile = await q1(`INSERT INTO artist_dsp_profiles (artist_id, provider, profile_url, profile_name, created_by)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (artist_id, provider) DO UPDATE SET profile_url=EXCLUDED.profile_url, profile_name=EXCLUDED.profile_name, updated_at=now()
      RETURNING id, artist_id, provider, profile_url, profile_name, created_by, created_at, updated_at`, [artist.id, provider, profileUrl, profileName, user!.id])
    await audit(user!.id, 'artist_dsp_profile.save', artist.id, { provider }, ip)
    return { profile }
  }],
  ['DELETE', '/api/artist-dsp-profiles/:id', 'user', async ({ user, params, ip }) => {
    const profile = await q1(`SELECT id, artist_id, provider FROM artist_dsp_profiles WHERE id=$1`, [mustUuid(params.id)])
    if (!profile) throw notFound('Artist profile not found.')
    await requireArtistProfileAccess(user!, profile.artist_id)
    await q(`DELETE FROM artist_dsp_profiles WHERE id=$1`, [profile.id])
    await audit(user!.id, 'artist_dsp_profile.remove', profile.artist_id, { provider: profile.provider }, ip)
    return { ok: true }
  }],

  // ── roster: a label invites an artist; the artist must accept before the label sees their catalogue ──
  ['GET', '/api/roster', 'user', async ({ user }) => ({
    items: (await q(user!.role === 'admin' ? `${ROSTER_SQL} ORDER BY r.created_at DESC LIMIT 500` : `${ROSTER_SQL} WHERE r.label_id=$1 OR r.artist_id=$1 ORDER BY r.created_at DESC LIMIT 500`, user!.role === 'admin' ? [] : [user!.id])).map(rosterView),
  })],
  ['POST', '/api/roster', ['label'], async ({ user, body, ip }) => {
    await limit(`ro:${user!.id}`, 30, 3600)
    const inv = str(body.invitee, 254).toLowerCase().replace(/^@/, ''); if (!inv) throw bad('Enter an artist username or email.', { invitee: 'required' })
    const a = await q1(`SELECT id, role, status FROM users WHERE (username=$1 OR lower(email)=$1) AND onboarded`, [inv])
    if (!a || a.status !== 'active') throw new HttpError(404, 'not_found', "We couldn't find an artist with that username or email.")
    if (a.role !== 'artist') throw bad('Only artist accounts can join a roster.', { invitee: 'not_artist' })
    let id: string
    try {
      const r = await q1(`INSERT INTO roster (label_id, artist_id) VALUES ($1,$2) RETURNING id`, [user!.id, a.id]); id = r!.id
    } catch (e: any) { if (e?.code === '23505') throw conflict('That artist is already on your roster or invited.', 'duplicate'); throw e }
    await notify(a.id, 'Roster invitation', `${user!.display_name || user!.username} invited you to their roster. Accepting lets them see your catalogue.`, id)
    await audit(user!.id, 'roster.invite', id, { artist: a.id }, ip)
    return { roster: rosterView((await q1(`${ROSTER_SQL} WHERE r.id=$1`, [id]))!) }
  }],
  ['POST', '/api/roster/:id/accept', ['artist'], async ({ user, params, ip }) => {
    const r = await q1(`UPDATE roster SET status='accepted' WHERE id=$1 AND artist_id=$2 AND status='pending' RETURNING *`, [mustUuid(params.id), user!.id])
    if (!r) throw notFound('Invitation not found.')
    await notify(r.label_id, 'Roster invitation accepted', `${user!.display_name || user!.username} joined your roster.`, r.id)
    await audit(user!.id, 'roster.accept', r.id, {}, ip)
    return { roster: rosterView((await q1(`${ROSTER_SQL} WHERE r.id=$1`, [r.id]))!) }
  }],
  // Either side can end it: the label withdraws or removes, the artist declines or leaves.
  ['DELETE', '/api/roster/:id', ['label', 'artist'], async ({ user, params, ip }) => {
    const r = await q1(`DELETE FROM roster WHERE id=$1 AND (label_id=$2 OR artist_id=$2) RETURNING *`, [mustUuid(params.id), user!.id])
    if (!r) throw notFound('Roster entry not found.')
    await audit(user!.id, 'roster.remove', r.id, {}, ip); return { ok: true }
  }],

  // ── cron: Vercel sends `Authorization: Bearer $CRON_SECRET` ──
  ['GET', '/api/cron/expire-plans', 'cron', async ({ req }) => {
    const secret = env('CRON_SECRET'), got = req.headers.get('authorization') ?? ''
    const want = `Bearer ${secret}`
    if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) throw forbidden()
    const rows = await q(`UPDATE users SET credits=0 WHERE credits>0 AND plan_expires_at IS NOT NULL AND plan_expires_at < now() RETURNING id`)
    for (const r of rows) await notify(r.id, 'Membership expired', 'Your membership ended and unused release credits expired. Renew to get new credits.')
    return { ok: true, expired: rows.length }
  }],
]
