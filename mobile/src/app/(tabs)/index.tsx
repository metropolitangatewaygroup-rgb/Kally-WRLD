import { useCallback, useState } from 'react'
import { RefreshControl, ScrollView, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, day } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Card, Chip, ErrorText, H1, Muted, Screen, colors } from '../../components/ui'

export default function Home() {
  const { user, refresh } = useSession()
  const [data, setData] = useState<{ releases: any[]; unread: number; usd: number | null } | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true); setErr(null)
    try {
      const [r, n, roy] = await Promise.all([get('/api/releases'), get('/api/notifications'), get('/api/royalties/summary').catch(() => null)])
      await refresh()
      setData({ releases: r.items ?? [], unread: (n.items ?? []).filter((x: any) => !x.read_at).length, usd: roy ? roy.balance_cents : null })
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } finally { setBusy(false) }
  }, [refresh])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const live = data?.releases.filter((r) => ['live', 'distributing', 'approved'].includes(r.status)).length ?? 0
  const review = data?.releases.filter((r) => ['in_review', 'needs_changes'].includes(r.status)).length ?? 0
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} tintColor={colors.red} />}>
    <H1>Hi {user?.display_name || user?.username}</H1>
    <Muted>{user?.membership ? `Member · renews by ${day(user.membership.expires_at)}` : 'No active membership'}</Muted>
    <Text style={{ height: 14 }} />
    <ErrorText>{err}</ErrorText>
    <Card><Muted>KC balance</Muted><Text style={{ color: colors.text, fontSize: 34, fontWeight: '700' }}>{user?.kc_balance ?? 0} KC</Text></Card>
    <Card><Muted>Royalties</Muted><Text style={{ color: colors.text, fontSize: 24, fontWeight: '700' }}>{data?.usd == null ? '—' : `$${(data.usd / 100).toFixed(2)}`}</Text></Card>
    <Card><Muted>Releases</Muted><Text style={{ color: colors.text }}>{data ? `${data.releases.length} total · ${live} live or approved · ${review} in review` : 'Loading…'}</Text></Card>
    {!!data?.unread && <Card><Chip text={`${data.unread} unread notification${data.unread === 1 ? '' : 's'}`} tone="amber" /></Card>}
  </ScrollView></Screen>
}
