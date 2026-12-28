// Expo push delivery. Best-effort: a failed push never fails the action that caused it. Off unless EXPO_PUSH_ENABLED=1.
import { q } from './db'
import { env } from './http'

export const TOKEN_RE = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/

export async function sendPush(userId: string, title: string, body: string, data: Record<string, unknown> = {}) {
  if (env('EXPO_PUSH_ENABLED') !== '1') return
  try {
    const tokens = (await q(`SELECT token FROM push_tokens WHERE user_id=$1`, [userId])).map((r) => r.token as string)
    if (!tokens.length) return
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
    if (env('EXPO_ACCESS_TOKEN')) headers.authorization = `Bearer ${env('EXPO_ACCESS_TOKEN')}`
    const res = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers, body: JSON.stringify(tokens.slice(0, 100).map((to) => ({ to, title: title.slice(0, 100), body: body.slice(0, 300), data, sound: 'default' }))), signal: AbortSignal.timeout(5000) })
    if (!res.ok) return
    const out: any = await res.json().catch(() => null)
    const dead = (out?.data ?? []).flatMap((t: any, i: number) => (t?.status === 'error' && t?.details?.error === 'DeviceNotRegistered' ? [tokens[i]] : []))
    if (dead.length) await q(`DELETE FROM push_tokens WHERE token = ANY($1)`, [dead])
  } catch { /* push is optional */ }
}
