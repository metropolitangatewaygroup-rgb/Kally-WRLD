import { HttpError, env } from './http'

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export async function sendEmail({ to, subject, text, html, idempotencyKey, headers }: { to: string; subject: string; text: string; html?: string; idempotencyKey?: string; headers?: Record<string, string> }) {
  const apiKey = env('RESEND_API_KEY')
  const domain = env('RESEND_EMAIL_DOMAIN')?.trim().replace(/^@/, '')
  if (!apiKey || !domain || !/^[a-z0-9.-]+$/i.test(domain)) throw new HttpError(503, 'email_not_configured', 'Email delivery is temporarily unavailable.')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from: `Kally Wrld <no-reply@${domain}>`, to: [to], subject, text, ...(html ? { html } : {}), ...(headers ? { headers } : {}) }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) throw new HttpError(503, 'email_delivery_failed', 'Email delivery is temporarily unavailable.')
  const result = await response.json().catch(() => ({})) as { id?: string }
  return result.id ?? null
}

export async function sendSupportEmail(to: string, subject: string, body: string, ticketId: string, idempotencyKey: string) {
  const text = `A new update on your Kally support request: ${subject}\n\n${body}\n\nSign in to your Kally workspace to reply.`
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;line-height:1.6;color:#171717"><h1>Kally support update</h1><p><strong>${escapeHtml(subject)}</strong></p><p>${escapeHtml(body).replace(/\n/g, '<br>')}</p><p>Sign in to your Kally workspace to reply.</p><small>Ticket ${escapeHtml(ticketId)}</small></body></html>`
  return sendEmail({ to, subject: `Kally support: ${subject}`, text, html, idempotencyKey })
}

export async function notifySupportTeam(subject: string, body: string, ticketId: string, idempotencyKey: string) {
  const recipients = (env('KALLY_ADMIN_EMAILS') ?? '').split(',').map((address) => address.trim()).filter((address) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
  await Promise.allSettled(recipients.map((address, index) => sendSupportEmail(address, subject, body, ticketId, `${idempotencyKey}-team-${index}`)))
}

export async function sendMarketingBatch(messages: { to: string; subject: string; body: string; unsubscribeUrl: string }[], idempotencyKey: string) {
  const apiKey = env('RESEND_API_KEY')
  const domain = env('RESEND_EMAIL_DOMAIN')?.trim().replace(/^@/, '')
  if (!apiKey || !domain || !/^[a-z0-9.-]+$/i.test(domain)) throw new HttpError(503, 'email_not_configured', 'Email delivery is temporarily unavailable.')
  if (!messages.length || messages.length > 100) throw new HttpError(400, 'invalid_batch', 'Email batches must contain between 1 and 100 messages.')
  const response = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(messages.map(({ to, subject, body, unsubscribeUrl }) => ({
      from: `Kally Wrld <no-reply@${domain}>`, to: [to], subject,
      text: `${body}\n\nUnsubscribe from Kally marketing emails: ${unsubscribeUrl}`,
      html: `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;line-height:1.6;color:#171717"><h1>Kally Wrld</h1><p>${escapeHtml(body).replace(/\n/g, '<br>')}</p><hr><p><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a> from marketing emails.</p></body></html>`,
      headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>` },
    }))),
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) throw new HttpError(503, 'email_delivery_failed', 'Email delivery is temporarily unavailable.')
  const result = await response.json().catch(() => ({})) as { data?: { id?: string }[] }
  return result.data ?? []
}

export async function sendAuthCode(to: string, code: string, purpose: 'verify_email' | 'password_reset') {
  const apiKey = env('RESEND_API_KEY')
  const domain = env('RESEND_EMAIL_DOMAIN')?.trim().replace(/^@/, '')
  if (!apiKey || !domain || !/^[a-z0-9.-]+$/i.test(domain)) {
    throw new HttpError(503, 'email_not_configured', 'Email delivery is temporarily unavailable.')
  }

  const verification = purpose === 'verify_email'
  const subject = verification ? 'Verify your Kally email' : 'Your Kally account is ready — set your password'
  const heading = verification ? 'Verify your email' : 'Welcome to Kally Wrld'
  const intro = verification ? 'Use the secure code below to verify your email address.' : 'An administrator created a Kally account for you. Set your password with the one-time code below to get started.'
  const text = `KALLY WRLD\n\n${heading}\n\n${intro}\n\n${code}\n\nEnter this six-digit code on the ${verification ? 'email verification' : 'password reset'} screen. It expires in 15 minutes. If you did not expect this email, contact Kally support.`
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#202124"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f5f7;padding:32px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden"><tr><td style="background:#171717;padding:24px 32px;color:#fff;font-weight:700;letter-spacing:1px">KALLY WRLD</td></tr><tr><td style="padding:36px 32px"><h1 style="margin:0 0 16px;font-size:26px;line-height:1.25">${heading}</h1><p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:#555">${intro}</p><div style="background:#f4f5f7;border-radius:8px;padding:20px;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#171717">${code}</div><p style="margin:24px 0 0;font-size:14px;line-height:1.6;color:#666">This code expires in 15 minutes. Enter it on the ${verification ? 'email verification' : 'password reset'} screen. If you did not expect this email, contact Kally support.</p></td></tr><tr><td style="padding:20px 32px;border-top:1px solid #eee;color:#888;font-size:12px">Your music. Your world.<br>Kally Wrld</td></tr></table></td></tr></table></body></html>`
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: `Kally Wrld <no-reply@${domain}>`, to: [to], subject, text, html }),
  })
  if (!response.ok) throw new HttpError(503, 'email_delivery_failed', 'Email delivery is temporarily unavailable.')
}
