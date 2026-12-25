// Talks to the same Kally API as the website. The session is the server's signed cookie, kept in the device keychain and sent by hand.
import * as SecureStore from 'expo-secure-store'
import Constants from 'expo-constants'

export const API_URL = String((Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'https://kally.world').replace(/\/$/, '')
const KEY = 'kw_session'
let cached: string | null | undefined
const listeners = new Set<() => void>()
export const onSignedOut = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message) } }

async function token() { if (cached === undefined) cached = await SecureStore.getItemAsync(KEY); return cached }
export async function setToken(v: string | null) { cached = v; if (v) await SecureStore.setItemAsync(KEY, v); else await SecureStore.deleteItemAsync(KEY) }
export const hasToken = async () => !!(await token())

async function captureCookie(res: Response) {
  const raw = res.headers.get('set-cookie'); if (!raw) return
  const m = /kw_session=([^;,\s]*)/.exec(raw); if (!m) return
  const cleared = !m[1] || /max-age=0/i.test(raw)
  await setToken(cleared ? null : m[1]!)
}

export async function request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const t = await token()
  const res = await fetch(`${API_URL}${path}`, {
    method, credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(t ? { Cookie: `${KEY}=${t}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  await captureCookie(res)
  const text = await res.text(); let data: any = null; try { data = text ? JSON.parse(text) : null } catch { /* non-JSON */ }
  if (!res.ok) {
    if (res.status === 401 && t && !path.startsWith('/api/auth/')) { await setToken(null); listeners.forEach((f) => f()) }
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status}).`)
  }
  return data as T
}
// For endpoints that answer with plain streamed text (the assistant). Reads the whole body.
export async function requestText(method: string, path: string, body?: unknown): Promise<string> {
  const t = await token()
  const res = await fetch(`${API_URL}${path}`, { method, credentials: 'omit', headers: { 'Content-Type': 'application/json', ...(t ? { Cookie: `${KEY}=${t}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  await captureCookie(res)
  const text = await res.text()
  if (!res.ok) { let m = `Request failed (${res.status}).`; try { m = JSON.parse(text)?.error?.message ?? m } catch { /* plain text */ } throw new ApiError(res.status, 'error', m) }
  return text
}
export const get = <T = any>(path: string) => request<T>('GET', path)
export const post = <T = any>(path: string, body: unknown = {}) => request<T>('POST', path, body)
export const patch = <T = any>(path: string, body: unknown = {}) => request<T>('PATCH', path, body)
export const put = <T = any>(path: string, body: unknown = {}) => request<T>('PUT', path, body)
export const del = <T = any>(path: string) => request<T>('DELETE', path)

export const money = (minor: number, currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 100)
export const day = (v: string) => new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
