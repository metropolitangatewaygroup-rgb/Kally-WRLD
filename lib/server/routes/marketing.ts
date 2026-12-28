import { createHmac, timingSafeEqual } from 'node:crypto'
import { q, q1 } from '../db'
import { bad, env, HttpError, mustUuid, str } from '../http'
import { audit } from '../util'
import { sendMarketingBatch } from '../email'
import type { Route } from '../router'

const ADMIN = ['admin'] as 'admin'[]
const unsubscribeToken = (userId: string, email: string) => {
  const secret = env('SESSION_SECRET')
  if (!secret || secret.length < 32) throw new HttpError(503, 'email_not_configured', 'Email preferences are temporarily unavailable.')
  return createHmac('sha256', secret).update(`${userId}:${email.toLowerCase()}`).digest('hex')
}
function verifyUnsubscribe(userId: string, token: string, email: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false
  const expected = Buffer.from(unsubscribeToken(userId, email), 'hex')
  const actual = Buffer.from(token, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
const unsubscribeUrl = (userId: string, email: string) => {
  const base = env('APP_URL')?.replace(/\/$/, '')
  if (!base) throw new HttpError(503, 'email_not_configured', 'Email delivery is temporarily unavailable.')
  const url = new URL('/api/marketing/unsubscribe', base)
  url.searchParams.set('uid', userId)
  url.searchParams.set('token', unsubscribeToken(userId, email))
  return url.toString()
}

export const routes: Route[] = [
  ['GET', '/api/marketing/preferences', 'user', async ({ user }) => {
    const row = await q1(`SELECT subscribed, consented_at, unsubscribed_at FROM marketing_preferences WHERE user_id=$1`, [user!.id])
    return { subscribed: row?.subscribed === true, consented_at: row?.consented_at ?? null, unsubscribed_at: row?.unsubscribed_at ?? null }
  }],
  ['PUT', '/api/marketing/preferences', 'user', async ({ user, body, ip }) => {
    if (typeof body.subscribed !== 'boolean') throw bad('Choose whether to receive marketing emails.', { subscribed: 'required' })
    const consentVersion = '2026-12'
    const row = await q1(`INSERT INTO marketing_preferences (user_id, subscribed, consented_at, consent_version, unsubscribed_at, updated_at)
      VALUES ($1,$2,CASE WHEN $2 THEN now() ELSE NULL END,CASE WHEN $2 THEN $3 ELSE NULL END,CASE WHEN $2 THEN NULL ELSE now() END,now())
      ON CONFLICT (user_id) DO UPDATE SET subscribed=EXCLUDED.subscribed,
        consented_at=CASE WHEN EXCLUDED.subscribed THEN now() ELSE marketing_preferences.consented_at END,
        consent_version=CASE WHEN EXCLUDED.subscribed THEN EXCLUDED.consent_version ELSE marketing_preferences.consent_version END,
        unsubscribed_at=CASE WHEN EXCLUDED.subscribed THEN NULL ELSE now() END, updated_at=now()
      RETURNING subscribed, consented_at, unsubscribed_at`, [user!.id, body.subscribed, consentVersion])
    await audit(user!.id, body.subscribed ? 'marketing.opt_in' : 'marketing.opt_out', user!.id, body.subscribed ? { consentVersion } : {}, ip)
    return { subscribed: row!.subscribed, consented_at: row!.consented_at, unsubscribed_at: row!.unsubscribed_at }
  }],
  ['GET', '/api/marketing/unsubscribe', 'public', async ({ query }) => {
    const uid = mustUuid(query.get('uid'))
    const token = query.get('token') ?? ''
    const user = await q1(`SELECT email FROM users WHERE id=$1`, [uid])
    if (!user || !verifyUnsubscribe(uid, token, user.email)) throw new HttpError(400, 'invalid_link', 'This unsubscribe link is invalid or expired.')
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Email preferences · Kally Wrld</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:560px;margin:10vh auto;padding:24px;color:#171717"><h1>Manage email preferences</h1><p>Unsubscribe from Kally Wrld marketing emails. Account and support messages will still be sent when needed.</p><button id="unsubscribe" style="padding:12px 18px;border:0;border-radius:8px;background:#c92520;color:#fff;font:inherit;cursor:pointer">Unsubscribe</button><p id="status" role="status"></p><script>document.getElementById('unsubscribe').addEventListener('click',async()=>{const response=await fetch(location.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({uid:${JSON.stringify(uid)},token:${JSON.stringify(token)}})});document.getElementById('status').textContent=response.ok?'You are unsubscribed.':'This link could not be used.';document.getElementById('unsubscribe').disabled=true})</script></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
  }],
  ['POST', '/api/marketing/unsubscribe', 'public', async ({ body }) => {
    const uid = mustUuid(body.uid)
    const token = str(body.token, 64)
    const user = await q1(`SELECT email FROM users WHERE id=$1`, [uid])
    if (!user || !verifyUnsubscribe(uid, token, user.email)) throw new HttpError(400, 'invalid_link', 'This unsubscribe link is invalid or expired.')
    await q(`UPDATE marketing_preferences SET subscribed=false, unsubscribed_at=now(), updated_at=now() WHERE user_id=$1`, [uid])
    return { ok: true }
  }],
  ['GET', '/api/admin/marketing/campaigns', ADMIN, async () => ({ items: await q(`SELECT id, subject, status, recipient_count, sent_count, failed_count, created_at, sent_at FROM marketing_campaigns ORDER BY created_at DESC LIMIT 100`) })],
  ['POST', '/api/admin/marketing/campaigns', ADMIN, async ({ user, body, ip }) => {
    const subject = str(body.subject, 160).trim()
    const content = str(body.body, 5000).trim()
    if (!subject || !content) throw bad('Add a subject and message.', { ...(!subject ? { subject: 'required' } : {}), ...(!content ? { body: 'required' } : {}) })
    const campaign = await q1(`INSERT INTO marketing_campaigns (created_by, subject, body) VALUES ($1,$2,$3) RETURNING id, subject, status, recipient_count, sent_count, failed_count, created_at, sent_at`, [user!.id, subject, content])
    await audit(user!.id, 'marketing.campaign_created', campaign!.id, {}, ip)
    return { campaign }
  }],
  ['POST', '/api/admin/marketing/campaigns/:id/send', ADMIN, async ({ user, params, ip }) => {
    const id = mustUuid(params.id)
    const campaign = await q1(`UPDATE marketing_campaigns SET status='sending' WHERE id=$1 AND status='draft' RETURNING *`, [id])
    if (!campaign) throw new HttpError(409, 'invalid_status', 'This campaign is already sending or has been sent.')
    const recipients = await q(`SELECT u.id, u.email FROM users u JOIN marketing_preferences m ON m.user_id=u.id WHERE m.subscribed=true AND u.status='active' AND u.email_verified_at IS NOT NULL ORDER BY u.id LIMIT 200`)
    await q(`INSERT INTO marketing_deliveries (campaign_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT (campaign_id,user_id) DO NOTHING`, [id, recipients.map((recipient) => recipient.id)])
    await q(`UPDATE marketing_campaigns SET recipient_count=$2 WHERE id=$1`, [id, recipients.length])
    let sent = 0, failed = 0
    const batches = Array.from({ length: Math.ceil(recipients.length / 100) }, (_, index) => recipients.slice(index * 100, (index + 1) * 100))
    for (const [batchIndex, batch] of batches.entries()) {
      await q(`UPDATE marketing_deliveries SET status='sending', updated_at=now() WHERE campaign_id=$1 AND user_id=ANY($2::uuid[]) AND status='pending'`, [id, batch.map((recipient) => recipient.id)])
      try {
        const results = await sendMarketingBatch(batch.map((recipient) => ({ to: recipient.email, subject: campaign.subject, body: campaign.body, unsubscribeUrl: unsubscribeUrl(recipient.id, recipient.email) })), `kally-campaign-${id}-${batchIndex}`)
        for (const [index, recipient] of batch.entries()) {
          const resendId = results[index]?.id ?? null
          const state = resendId ? 'sent' : 'failed'
          await q(`UPDATE marketing_deliveries SET status=$3, resend_id=$4, updated_at=now() WHERE campaign_id=$1 AND user_id=$2`, [id, recipient.id, state, resendId])
          if (resendId) sent++
          else failed++
        }
      } catch {
        await q(`UPDATE marketing_deliveries SET status='failed', updated_at=now() WHERE campaign_id=$1 AND user_id=ANY($2::uuid[])`, [id, batch.map((recipient) => recipient.id)])
        failed += batch.length
      }
    }
    const status = failed ? (sent ? 'partial' : 'failed') : 'sent'
    const updated = await q1(`UPDATE marketing_campaigns SET status=$2, sent_count=$3, failed_count=$4, sent_at=now() WHERE id=$1 RETURNING id, subject, status, recipient_count, sent_count, failed_count, created_at, sent_at`, [id, status, sent, failed])
    await audit(user!.id, 'marketing.campaign_sent', id, { sent, failed, recipients: recipients.length }, ip)
    return { campaign: updated }
  }],
]
