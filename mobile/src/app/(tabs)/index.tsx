import { useCallback, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { get, day, money } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Card, Center, Chip, Cover, Divider, Empty, ErrorText, Group, Hero, Label, Muted, Row, Screen, Section, Stat, colors } from '../../components/ui'

const tone = (s: string) => (['live', 'approved', 'distributing'].includes(s) ? 'green' : ['needs_changes', 'rejected', 'takedown'].includes(s) ? 'red' : s === 'in_review' ? 'amber' : 'muted') as 'green' | 'red' | 'amber' | 'muted'
const Action = ({ icon, label, to }: { icon: keyof typeof Ionicons.glyphMap; label: string; to: string }) => <Pressable onPress={() => router.push(to as never)} style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 8, paddingVertical: 14, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, opacity: pressed ? 0.8 : 1 })}><Ionicons name={icon} size={22} color={colors.red} /><Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>{label}</Text></Pressable>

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
  const hour = new Date().getHours(), hi = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} tintColor={colors.red} />}>
    <Muted>{hi}</Muted>
    <Text style={{ color: colors.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.5, marginBottom: 16 }}>{user?.display_name || user?.username}</Text>
    <ErrorText>{err}</ErrorText>
    <Hero><Label>KC balance</Label><Text style={{ color: '#fff', fontSize: 46, fontWeight: '800', letterSpacing: -1 }}>{user?.kc_balance ?? 0}<Text style={{ fontSize: 18, fontWeight: '600' }}> KC</Text></Text>
      <Muted>{user?.membership ? `Member · ${user.membership.period} · until ${day(user.membership.expires_at)}` : 'No active membership'}</Muted></Hero>
    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
      <Action icon="add-circle-outline" label="New release" to="/release/new" /><Action icon="cash-outline" label="Royalties" to="/royalties" /><Action icon="wallet-outline" label="Wallet" to="/(tabs)/wallet" />
    </View>
    {!data && !err ? <Center /> : <>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
        <Stat label="Royalties" value={data?.usd == null ? '—' : money(data.usd, 'USD')} /><Stat label="Live" value={String(live)} /><Stat label="In review" value={String(review)} />
      </View>
      {!!data?.unread && <Pressable onPress={() => router.push('/(tabs)/more')}><Card tone="accent"><Chip text={`${data.unread} unread`} tone="amber" /><Muted>You have new notifications.</Muted></Card></Pressable>}
      <Section action={(data?.releases ?? []).length > 3 ? 'See all' : undefined} onAction={() => router.push('/(tabs)/releases')}>Recent releases</Section>
      {(data?.releases ?? []).length === 0 ? <Empty icon="disc-outline">Nothing here yet. Create your first release to get started.</Empty> : <Group>{data!.releases.slice(0, 4).map((r, i) => <View key={r.id}>{i > 0 && <Divider />}<Row lead={<Cover uri={r.artwork_url} size={56} />} title={r.title} sub={`${String(r.type).toUpperCase()} · ${r.release_date ? day(r.release_date) : 'No date'}`} right={<Chip text={String(r.status).replace('_', ' ')} tone={tone(r.status)} />} onPress={() => router.push(`/release/${r.id}`)} /></View>)}</Group>}
    </>}
  </ScrollView></Screen>
}
