// Paystack server-side client. The secret key never leaves the server.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, HttpError } from './http'

const API = 'https://api.paystack.co'
export const paystackConfigured = () => !!env('PAYSTACK_SECRET_KEY')

async function ps(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}) {
  const key = env('PAYSTACK_SECRET_KEY')
  if (!key) throw new HttpError(503, 'not_configured', 'Payments are not configured yet.')
  let res: Response
  try {
    res = await fetch(API + path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) })
  } catch { throw new HttpError(503, 'upstream', 'Payment provider is unreachable. Try again shortly.') }
  let data: any = {}; try { data = await res.json() } catch {}
  if (res.status >= 500) throw new HttpError(503, 'upstream', 'Payment provider is unavailable. Try again shortly.')
  return { ok: res.ok && data.status === true, status: res.status, data: data.data, message: data.message as string | undefined }
}
export const initialize = (a: { email: string; amountKobo: number; reference: string; callbackUrl: string; metadata: unknown; currency?: string }) =>
  ps('/transaction/initialize', { method: 'POST', body: { email: a.email, amount: a.amountKobo, currency: a.currency ?? 'NGN', reference: a.reference, callback_url: a.callbackUrl, metadata: a.metadata } })
export const verify = (reference: string) => ps(`/transaction/verify/${encodeURIComponent(reference)}`)
export const listBanks = () => ps('/bank?country=nigeria&perPage=200')
export const resolveAccount = (number: string, code: string) => ps(`/bank/resolve?account_number=${encodeURIComponent(number)}&bank_code=${encodeURIComponent(code)}`)

export function validWebhook(rawBody: string, signature: string | null): boolean {
  const key = env('PAYSTACK_SECRET_KEY')
  if (!key || !signature) return false
  const a = Buffer.from(createHmac('sha512', key).update(rawBody).digest('hex')), b = Buffer.from(signature)
  return a.length === b.length && timingSafeEqual(a, b)
}
