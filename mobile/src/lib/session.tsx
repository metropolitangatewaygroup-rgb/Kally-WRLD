import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { get, post, setToken, onSignedOut, hasToken } from './api'
import { iapLogout } from './iap'
import { registerPush, unregisterPush } from './push'

export type User = { id: string; username: string; email: string; display_name?: string | null; role: 'artist' | 'label' | 'staff' | 'admin'; kc_balance?: number; membership?: { period: 'monthly' | 'annual'; expires_at: string } | null }
type Ctx = { user: User | null; loading: boolean; refresh: () => Promise<void>; signIn: (identifier: string, password: string) => Promise<void>; signOut: () => Promise<void> }
const C = createContext<Ctx>(null as unknown as Ctx)
export const useSession = () => useContext(C)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null), [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try { setUser((await hasToken()) ? (await get<{ user: User | null }>('/api/me')).user : null) } catch { setUser(null) } finally { setLoading(false) }
  }, [])
  useEffect(() => { if (user) void registerPush() }, [user?.id])
  useEffect(() => { void refresh(); return onSignedOut(() => setUser(null)) }, [refresh])
  const signIn = useCallback(async (identifier: string, password: string) => { await post('/api/auth/login', { identifier, password }); await refresh() }, [refresh])
  const signOut = useCallback(async () => { await unregisterPush(); try { await post('/api/auth/logout') } catch { /* already gone */ } await setToken(null); await iapLogout(); setUser(null) }, [])
  const v = useMemo(() => ({ user, loading, refresh, signIn, signOut }), [user, loading, refresh, signIn, signOut])
  return <C.Provider value={v}>{children}</C.Provider>
}
