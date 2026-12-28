import { createHash } from 'node:crypto'
import { q, q1, tx } from '../db'
import { HttpError, bad, forbidden, str, env, json, USERNAME_RE, EMAIL_RE, CODE_RE } from '../http'
import { limit, audit } from '../util'
import { createEmailCode, emailCodeHash, hashPassword, matchesEmailCode, validPassword, verifyPassword } from '../auth-security'
import { sendAuthCode } from '../email'
import { signSession, cookieHeader, SESSION_TTL } from '../session'
import { userView } from '../views'
import type { Route } from '../router'

const ident = (value: unknown) => str(value, 255).toLowerCase().replace(/^@/, '')
const sessionConfigured = () => { if ((env('SESSION_SECRET')?.length ?? 0) < 32) throw new HttpError(503, 'not_configured', 'Sign-in is temporarily unavailable.') }
const emailConfigured = () => { sessionConfigured(); if (!env('RESEND_API_KEY') || !env('RESEND_EMAIL_DOMAIN')) throw new HttpError(503, 'not_configured', 'Email verification is temporarily unavailable.') }
const requirePassword = (value: unknown) => { const p = typeof value === 'string' ? value : ''; if (!validPassword(p)) throw bad('Use a password between 12 and 128 characters.', { password: 'invalid' }); return p }

export async function issueCode(userId: string, email: string, purpose: 'verify_email' | 'password_reset') {
  emailConfigured()
  const code = createEmailCode()
  await q(`UPDATE auth_codes SET consumed_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL`, [userId, purpose])
  await q(`INSERT INTO auth_codes (user_id, purpose, code_hash, expires_at) VALUES ($1,$2,$3,now()+interval '15 minutes')`, [userId, purpose, emailCodeHash(userId, purpose, code)])
  await sendAuthCode(email, code, purpose)
}

async function loadCode(userId: string, purpose: 'verify_email' | 'password_reset') {
  return q1(`UPDATE auth_codes SET attempts=attempts+1 WHERE id=(SELECT id FROM auth_codes WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 1) AND attempts<5 RETURNING *`, [userId, purpose])
}

async function establish(userId: string, ip: string) {
  const user = await q1(`SELECT * FROM users WHERE id=$1`, [userId])
  if (!user) throw new HttpError(401, 'invalid_credentials', 'Email, username, or password is incorrect.')
  if (user.status !== 'active') throw forbidden('This account is suspended.')
  if (env('KALLY_ADMIN_EMAILS') && user.email_verified_at) {
    const admins = env('KALLY_ADMIN_EMAILS')!.toLowerCase().split(',').map((item) => item.trim()).filter(Boolean)
    if (admins.includes(String(user.email).toLowerCase()) && user.role !== 'admin') {
      const promoted = await q1(`UPDATE users SET role='admin', onboarded=true WHERE id=$1 RETURNING *`, [user.id])
      if (promoted) { await audit(user.id, 'admin.bootstrap', user.id, {}, ip); Object.assign(user, promoted) }
    }
  }
  await q(`UPDATE users SET last_login_at=now() WHERE id=$1`, [user.id])
  return json({ user: await userView(user), onboarded: user.onboarded }, 200, { 'Set-Cookie': cookieHeader(signSession(user.id, user.session_version), SESSION_TTL) })
}

export const routes: Route[] = [
  ['GET', '/api/username/check/:u', 'public', async ({ params, ip }) => {
    const username = ident(decodeURIComponent(params.u))
    await limit(`uc:${ip}`, 60, 600)
    if (!USERNAME_RE.test(username) || username.includes('__') || username.endsWith('_')) return { available: false }
    return { available: !(await q1(`SELECT 1 FROM users WHERE lower(username)=$1`, [username])) }
  }],

  ['POST', '/api/auth/signup', 'public', async ({ body, ip }) => {
    emailConfigured()
    const email = ident(body.email), username = ident(body.username), password = requirePassword(body.password)
    const inviteCode = str(body.invite_code, 40).trim().toUpperCase()
    const referralCode = str(body.referral_code, 14).trim().toUpperCase()
    if (referralCode && !/^KALLY-[ALS]-[0-9]{6}$/.test(referralCode)) throw bad('That referral code is invalid.', { referral_code: 'invalid' })
    const adminEmails = (env('KALLY_ADMIN_EMAILS') ?? '').toLowerCase().split(',').map((item) => item.trim()).filter(Boolean)
    const isBootstrapAdmin = adminEmails.includes(email)
    if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.', { email: 'invalid' })
    if (!USERNAME_RE.test(username) || username.includes('__') || username.endsWith('_')) throw bad('Username must be 3–20 characters, starting with a letter and using letters, numbers, or single underscores.', { username: 'invalid' })
    await limit(`su:ip:${ip}`, 8, 600); await limit(`su:em:${email}`, 3, 600)
    if (await q1(`SELECT 1 FROM users WHERE lower(email)=$1`, [email])) throw new HttpError(409, 'email_taken', 'An account already uses that email. Try signing in or resetting your password.')
    if (await q1(`SELECT 1 FROM users WHERE lower(username)=$1`, [username])) throw new HttpError(409, 'username_taken', `@${username} isn't available.`)
    if (!isBootstrapAdmin && !/^[A-Z0-9-]{12,40}$/.test(inviteCode)) throw new HttpError(403, 'invite_required', 'A valid closed-beta invitation is required to create an account.')
    const passwordHash = await hashPassword(password)
    let user: any
    try {
      user = await tx(async (d) => {
        if (!isBootstrapAdmin) {
          const inviteHash = createHash('sha256').update(inviteCode).digest('hex')
          const redeemed = await d.q1(`UPDATE beta_invites SET redeemed_at=now() WHERE code_hash=$1 AND redeemed_at IS NULL AND expires_at>now() RETURNING id`, [inviteHash])
          if (!redeemed) throw new HttpError(403, 'invite_invalid', 'That invitation is invalid, expired, or already used.')
        }
        const referrer = referralCode ? await d.q1(`SELECT c.id, c.owner_id FROM referral_codes c JOIN users u ON u.id=c.owner_id
          WHERE c.code=$1 AND u.role IN ('artist','label','staff') AND u.status='active' FOR SHARE OF c`, [referralCode]) : null
        if (referralCode && !referrer) throw new HttpError(400, 'invalid_referral', 'That referral code is invalid or inactive.')
        const created = await d.q1(`INSERT INTO users (username, email, password_hash, role, onboarded, session_version) VALUES ($1,$2,$3,'artist',false,0) RETURNING *`, [username, email, passwordHash])
        if (created && referrer) await d.q(`INSERT INTO referral_attributions (referred_user_id, referrer_id, referral_code_id) VALUES ($1,$2,$3)`, [created.id, referrer.owner_id, referrer.id])
        return created
      })
    } catch (error: any) {
      if (error?.code === '23505') throw new HttpError(409, 'account_taken', 'That email or username is already in use.')
      throw error
    }
    if (!user) throw new HttpError(500, 'internal', 'Something went wrong.')
    await issueCode(user.id, email, 'verify_email')
    await audit(user.id, 'user.created_pending', user.id, { via: 'kally_signup' }, ip)
    return { message: 'A six-digit verification code was sent to your email.' }
  }],

  ['POST', '/api/auth/verify-email', 'public', async ({ body, ip }) => {
    sessionConfigured()
    const email = ident(body.email), code = str(body.code, 12)
    if (!EMAIL_RE.test(email) || !CODE_RE.test(code)) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    await limit(`ev:ip:${ip}`, 20, 600); await limit(`ev:em:${email}`, 8, 600)
    const user = await q1(`SELECT * FROM users WHERE lower(email)=$1`, [email])
    if (!user || user.status !== 'active' || user.email_verified_at) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    const challenge = await loadCode(user.id, 'verify_email')
    if (!challenge || !matchesEmailCode(user.id, 'verify_email', code, challenge.code_hash)) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    const verified = await tx(async (d) => {
      const consumed = await d.q1(`UPDATE auth_codes SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL RETURNING id`, [challenge.id])
      if (!consumed) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
      const verified = await d.q1(`UPDATE users SET email_verified_at=now() WHERE id=$1 AND status='active' AND email_verified_at IS NULL RETURNING *`, [user.id])
      if (verified) await d.q(`UPDATE referral_attributions SET verified_at=now() WHERE referred_user_id=$1 AND verified_at IS NULL`, [user.id])
      return verified
    })
    if (!verified) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    await audit(verified.id, 'user.email_verified', verified.id, {}, ip)
    return establish(verified.id, ip)
  }],

  ['POST', '/api/auth/verification/resend', 'public', async ({ body, ip }) => {
    emailConfigured()
    const email = ident(body.email)
    if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.', { email: 'invalid' })
    await limit(`evr:ip:${ip}`, 10, 600); await limit(`evr:em:${email}`, 3, 600)
    const user = await q1(`SELECT id, email FROM users WHERE lower(email)=$1 AND email_verified_at IS NULL AND status='active'`, [email])
    if (user) await issueCode(user.id, user.email, 'verify_email').catch(() => undefined)
    return { message: 'If the account needs verification, a new code has been sent.' }
  }],

  ['POST', '/api/auth/login', 'public', async ({ body, ip }) => {
    sessionConfigured()
    const identifier = ident(body.identifier), password = typeof body.password === 'string' ? body.password.slice(0, 129) : ''
    if (!identifier || !password) throw bad('Enter your username or email and password.', { identifier: 'required' })
    await limit(`li:ip:${ip}`, 15, 600); await limit(`li:id:${identifier}`, 8, 600)
    const user = await q1(`SELECT * FROM users WHERE lower(username)=$1 OR lower(email)=$1 LIMIT 1`, [identifier])
    if (!user || user.status !== 'active' || !user.email_verified_at || !(await verifyPassword(password, user.password_hash))) {
      throw new HttpError(401, 'invalid_credentials', 'Email, username, or password is incorrect.')
    }
    return establish(user.id, ip)
  }],

  ['POST', '/api/auth/password-reset/start', 'public', async ({ body, ip }) => {
    emailConfigured()
    const email = ident(body.email)
    if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.', { email: 'invalid' })
    await limit(`pr:ip:${ip}`, 10, 600); await limit(`pr:em:${email}`, 3, 600)
    const user = await q1(`SELECT id, email FROM users WHERE lower(email)=$1 AND status='active'`, [email])
    if (user) await issueCode(user.id, user.email, 'password_reset').catch(() => undefined)
    return { message: 'If an active account uses that email, a password reset code has been sent.' }
  }],

  ['POST', '/api/auth/password-reset/complete', 'public', async ({ body, ip }) => {
    sessionConfigured()
    const email = ident(body.email), code = str(body.code, 12), password = requirePassword(body.password)
    if (!EMAIL_RE.test(email) || !CODE_RE.test(code)) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    await limit(`prv:ip:${ip}`, 20, 600); await limit(`prv:em:${email}`, 8, 600)
    const user = await q1(`SELECT * FROM users WHERE lower(email)=$1 AND status='active'`, [email])
    if (!user) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    const challenge = await loadCode(user.id, 'password_reset')
    if (!challenge || !matchesEmailCode(user.id, 'password_reset', code, challenge.code_hash)) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
    const passwordHash = await hashPassword(password)
    const reset = await tx(async (d) => {
      const consumed = await d.q1(`UPDATE auth_codes SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL RETURNING id`, [challenge.id])
      if (!consumed) throw new HttpError(401, 'bad_code', 'Incorrect or expired code.')
      return d.q1(`UPDATE users SET password_hash=$2, email_verified_at=COALESCE(email_verified_at,now()), session_version=session_version+1, last_login_at=now() WHERE id=$1 AND status='active' RETURNING *`, [user.id, passwordHash])
    })
    if (!reset) throw forbidden('This account is suspended.')
    await audit(reset.id, 'user.password_reset', reset.id, {}, ip)
    return json({ user: await userView(reset), onboarded: reset.onboarded }, 200, { 'Set-Cookie': cookieHeader(signSession(reset.id, reset.session_version), SESSION_TTL) })
  }],

  ['POST', '/api/auth/password/change', 'user', async ({ user, body, ip }) => {
    const current = typeof body.current_password === 'string' ? body.current_password.slice(0, 129) : ''
    const next = requirePassword(body.new_password)
    if (!(await verifyPassword(current, user!.password_hash))) throw new HttpError(401, 'invalid_credentials', 'Current password is incorrect.')
    const passwordHash = await hashPassword(next)
    const updated = await q1(`UPDATE users SET password_hash=$2, session_version=session_version+1 WHERE id=$1 AND status='active' RETURNING *`, [user!.id, passwordHash])
    if (!updated) throw forbidden('This account is suspended.')
    await audit(updated.id, 'user.password_changed', updated.id, {}, ip)
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(signSession(updated.id, updated.session_version), SESSION_TTL) })
  }],

  ['POST', '/api/auth/logout-all', 'user', async ({ user, ip }) => {
    await q(`UPDATE users SET session_version=session_version+1 WHERE id=$1`, [user!.id])
    await audit(user!.id, 'user.logout_all', user!.id, {}, ip)
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', 0) })
  }],
  ['POST', '/api/auth/logout', 'public', async () => json({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', 0) })],
  ['GET', '/api/me', 'optional', async ({ user }) => ({ user: user ? await userView(user) : null })],

  ['POST', '/api/onboarding', 'user', async ({ user, body, ip }) => {
    if (user!.onboarded) throw new HttpError(409, 'conflict', 'Already set up.')
    if (!['artist', 'label'].includes(body.account_type)) throw bad('Choose Artist or Record Label.', { account_type: 'required' })
    const updated = await tx(async (d) => {
      const workspace = await d.q1(`SELECT id, name, account_type FROM workspaces WHERE owner_id=$1 FOR UPDATE`, [user!.id])
      if (!workspace) throw new HttpError(409, 'workspace_required', 'Create your workspace before choosing an account type.')
      if (workspace.account_type && workspace.account_type !== body.account_type) throw new HttpError(409, 'workspace_configured', 'This workspace has already been configured.')
      await d.q(`UPDATE workspaces SET account_type=$2 WHERE id=$1 AND account_type IS NULL`, [workspace.id, body.account_type])
      const updated = await d.q1(`UPDATE users SET role=$2, onboarded=true, display_name=COALESCE($3, display_name) WHERE id=$1 AND role IN ('artist','label') AND onboarded=false RETURNING *`, [user!.id, body.account_type, str(body.display_name, 80) || workspace.name])
      if (!updated) throw new HttpError(409, 'conflict', 'Already set up.')
      return updated
    })
    await audit(updated.id, 'workspace.configured', updated.id, { account_type: body.account_type }, ip)
    return { user: await userView(updated) }
  }],
]
