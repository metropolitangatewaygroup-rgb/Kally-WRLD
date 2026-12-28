'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff } from 'lucide-react'
import { z } from 'zod'
import { api, getDemoMode } from '@/lib/api/client'
import { userSchema } from '@/lib/api/schemas'

type Mode = 'login' | 'register'
type Stage = 'details' | 'verify' | 'reset-start' | 'reset-code'
const resultSchema = z.object({ user: userSchema, onboarded: z.boolean() })
const messageSchema = z.object({ message: z.string(), demo_code: z.string().optional() })

export function AuthPage({ mode }: { mode: Mode }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [stage, setStage] = useState<Stage>('details')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [referralCode, setReferralCode] = useState('')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [available, setAvailable] = useState<boolean | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const isMock = getDemoMode()

  useEffect(() => {
    if (mode !== 'register') return
    const value = new URLSearchParams(window.location.search).get('ref') ?? ''
    if (/^KALLY-[ALS]-[0-9]{6}$/i.test(value)) setReferralCode(value.toUpperCase())
  }, [mode])

  async function completeAuth(result: { user: z.infer<typeof userSchema>; onboarded: boolean }) {
    await queryClient.invalidateQueries({ queryKey: ['current-user'] })
    router.push(result.onboarded ? '/app' : '/onboarding')
  }

  async function submitDetails(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(''); setNotice(''); setBusy(true)
    try {
      if (mode === 'login') {
        const result = await api.post('/api/auth/login', { identifier, password }, resultSchema)
        await completeAuth(result)
      } else {
        const result = await api.post('/api/auth/signup', { email, username, password, invite_code: inviteCode, ...(referralCode ? { referral_code: referralCode } : {}) }, messageSchema)
        setIdentifier(email)
        setNotice(isMock ? `Demo code: ${result.demo_code ?? '123456'}` : result.message)
        setCode('')
        setStage('verify')
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'We could not complete that request.') }
    finally { setBusy(false) }
  }

  async function submitCode(event: React.FormEvent<HTMLFormElement>, reset = false) {
    event.preventDefault()
    setError(''); setBusy(true)
    try {
      const result = await api.post(reset ? '/api/auth/password-reset/complete' : '/api/auth/verify-email', reset ? { email, code, password } : { email, code }, resultSchema)
      await completeAuth(result)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'That code could not be verified.') }
    finally { setBusy(false) }
  }

  async function startReset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(''); setNotice(''); setBusy(true)
    try {
      const result = await api.post('/api/auth/password-reset/start', { email }, messageSchema)
      setNotice(isMock ? `Demo code: ${result.demo_code ?? '123456'}` : result.message)
      setCode('')
      setStage('reset-code')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not request a reset code.') }
    finally { setBusy(false) }
  }

  async function resendCode() {
    setError(''); setBusy(true)
    try {
      const result = await api.post('/api/auth/verification/resend', { email }, messageSchema)
      setNotice(isMock ? `Demo code: ${result.demo_code ?? '123456'}` : result.message)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not resend the code.') }
    finally { setBusy(false) }
  }

  async function checkUsername() {
    setAvailable(null)
    if (!/^[a-z][a-z0-9_]{1,18}[a-z0-9]$/i.test(username) || username.includes('__')) return
    try {
      const result = await api.get(`/api/username/check/${encodeURIComponent(username)}`, z.object({ available: z.boolean() }))
      setAvailable(result.available)
    } catch { setAvailable(null) }
  }

  const title = stage === 'verify' ? 'Check your email.' : stage === 'reset-start' || stage === 'reset-code' ? stage === 'reset-start' ? 'Reset your password.' : 'Check your email.' : mode === 'login' ? 'Sign in to Kally.' : 'Create your Kally account.'
  const subtitle = stage === 'verify' || stage === 'reset-code' ? `Enter the six-digit code we sent to ${email}.` : stage === 'reset-start' ? 'If this email is linked to an active account, we will send a reset code.' : mode === 'login' ? 'Sign in to manage your music and releases.' : 'Create an account to manage your music, releases, and earnings.'

  return <main className={`auth-page${isMock ? ' auth-page-demo' : ''}`}>
    <Image src="/brand/kally-banner.jpg" alt="" fill priority sizes="100vw" className="auth-image" />
    <div className="auth-shade" aria-hidden="true" />
    <header><Link href="/" className="brand"><Image src="/brand/kw-mark-white.png" alt="" width={30} height={30} style={{ width: 30, height: 30 }} />Kally Wrld</Link><span>YOUR MUSIC. YOUR WORLD.</span></header>
    <div className="auth-layout">
    <section className="auth-card" aria-labelledby="auth-title">
      <span className="eyebrow">{stage.startsWith('reset') ? 'ACCOUNT RECOVERY' : mode === 'login' ? 'WELCOME BACK' : 'START YOUR JOURNEY'}</span>
      <h1 id="auth-title" className="font-serif">{title}</h1>
      <p>{subtitle}</p>
      <div className="auth-security-note"><Check size={18} aria-hidden="true" /><span>Kally keeps your account and password secure.</span></div>
      {isMock && <div className="mock-hint" role="note">Demo mode: verification codes are <strong>123456</strong>.</div>}
      {notice && <div className="inline-notice" role="status">{notice}</div>}
      {error && <div className="inline-error" role="alert">{error}</div>}

      {stage === 'details' && <form onSubmit={submitDetails} className="form-stack">
        {mode === 'login' ? <>
          <label>Username or email<input autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="you@example.com or username" required /></label>
          <label>Password<span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={128} /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}><span className="sr-only">{showPassword ? 'Hide password' : 'Show password'}</span>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></span></label>
          <button type="button" className="quiet-button" onClick={() => { setEmail(identifier.includes('@') ? identifier : ''); setStage('reset-start'); setError(''); setNotice('') }}>Forgot password?</button>
        </> : <>
          <label>Invitation code<input autoComplete="off" value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())} placeholder="KALLY-…" required minLength={12} maxLength={40} /><small>An invitation is required while Kally is in closed beta.</small></label>
          <label>Referral code (optional)<input autoComplete="off" value={referralCode} onChange={(event) => setReferralCode(event.target.value.toUpperCase().slice(0, 14))} placeholder="KALLY-A-123456" maxLength={14} /><small>Referral links fill this in automatically.</small></label>
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /></label>
          <label>Username<input autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); setAvailable(null) }} onBlur={() => void checkUsername()} placeholder="yourname" required minLength={3} maxLength={20} /><small className={available === true ? 'success-copy' : available === false ? 'danger-copy' : ''}>{available === true ? 'Username available' : available === false ? 'Username unavailable' : '3–20 characters · letters, numbers, single underscores'}</small></label>
          <label>Password<span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} maxLength={128} /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}><span className="sr-only">{showPassword ? 'Hide password' : 'Show password'}</span>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></span><small>Use 12 or more characters.</small></label>
        </>}
        <button className="button button-red full" disabled={busy || (mode === 'register' && available === false)}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}<ArrowRight /></button>
      </form>}

      {stage === 'verify' && <form className="form-stack" onSubmit={(event) => void submitCode(event)}>
        <label>Six-digit code<input className="otp-code-input" type="text" autoComplete="one-time-code" inputMode="numeric" enterKeyHint="go" pattern="[0-9]{6}" aria-label="Six-digit verification code" aria-describedby="verification-code-help" autoFocus dir="ltr" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} onPaste={(event) => { const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6); if (pasted) { event.preventDefault(); setCode(pasted) } }} maxLength={6} required /><small id="verification-code-help">Paste or autofill the code from your email.</small></label>
        <button className="button button-red full" type="submit" disabled={busy || code.length !== 6}>Verify email <Check /></button>
        <button type="button" className="quiet-button" disabled={busy} onClick={() => void resendCode()}>Send a new code</button>
        <button type="button" className="quiet-button" onClick={() => { setStage('details'); setCode(''); setNotice(''); setError('') }}><ArrowLeft /> Use a different email</button>
      </form>}

      {stage === 'reset-start' && <form className="form-stack" onSubmit={startReset}>
        <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /></label>
        <button className="button button-red full" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset code'}<ArrowRight /></button>
        <button type="button" className="quiet-button" onClick={() => { setStage('details'); setError(''); setNotice('') }}><ArrowLeft /> Back to log in</button>
      </form>}

      {stage === 'reset-code' && <form className="form-stack" onSubmit={(event) => void submitCode(event, true)}>
        <label>Six-digit code<input className="otp-code-input" type="text" autoComplete="one-time-code" inputMode="numeric" enterKeyHint="go" pattern="[0-9]{6}" aria-label="Six-digit reset code" autoFocus dir="ltr" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} onPaste={(event) => { const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6); if (pasted) { event.preventDefault(); setCode(pasted) } }} maxLength={6} required /></label>
        <label>New password<span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={128} required /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}><span className="sr-only">{showPassword ? 'Hide password' : 'Show password'}</span>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></span><small>Use 12 or more characters.</small></label>
        <button className="button button-red full" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Updating…' : 'Reset password'}<Check /></button>
      </form>}

      <div className="auth-switch">{mode === 'login' ? <>New to Kally? <Link href="/register">Create an account</Link></> : <>Already have an account? <Link href="/login">Log in</Link></>}</div>
    </section>
    <aside className="auth-aside" aria-label="Kally Wrld artist services">
      <span className="eyebrow">INDEPENDENT, ALWAYS</span>
      <h2 className="font-serif">Your next release.<br /><span>Your next chapter.</span></h2>
      <p>Everything you need to release your music, follow its progress, and understand what you earn.</p>
      <div className="auth-feature-list">
        <div><Check aria-hidden="true" /><span>Keep control of your music and rights</span></div>
        <div><Check aria-hidden="true" /><span>See every step from review to release</span></div>
        <div><Check aria-hidden="true" /><span>Track royalties in one clear ledger</span></div>
      </div>
    </aside>
    </div>
    <footer><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/contact">Get support</Link></footer>
  </main>
}
