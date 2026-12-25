import { useCallback, useState } from 'react'
import { FlatList, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { get, post, day } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Card, ErrorText, Muted, Screen, colors } from '../../components/ui'

export default function More() {
  const { user, signOut } = useSession()
  const [items, setItems] = useState<any[]>([]), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems((await get('/api/notifications')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load notifications.') } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  async function markRead() { try { await post('/api/notifications/read', {}); await load() } catch { /* ignore */ } }
  return <Screen pad={false}><FlatList data={items} keyExtractor={(n) => n.id} contentContainerStyle={{ padding: 16 }}
    ListHeaderComponent={<>
      <Card><Text style={{ color: colors.text, fontWeight: '600' }}>{user?.display_name || user?.username}</Text><Muted>{user?.email} · {user?.role}</Muted></Card>
      {([['Royalties & payouts', '/royalties'], ['Bank accounts', '/bank'], ['Contracts', '/contracts'], ['Referrals', '/referrals'], ['Support', '/support'], ['Profile & security', '/profile']] as const).map(([t, h]) => <View key={h} style={{ marginBottom: 8 }}><Button title={t} kind="ghost" onPress={() => router.push(h)} /></View>)}
      <Text style={{ height: 8 }} /><Button title="Sign out" kind="ghost" onPress={() => void signOut()} />
      <Text style={{ color: colors.text, fontWeight: '600', marginTop: 20, marginBottom: 8 }}>Notifications</Text><ErrorText>{err}</ErrorText>
      {items.some((n) => !n.read_at) && <Button title="Mark all as read" kind="ghost" onPress={() => void markRead()} />}
    </>}
    ListEmptyComponent={<Muted>Nothing yet.</Muted>}
    renderItem={({ item: n }) => <Card><Text style={{ color: colors.text, fontWeight: n.read_at ? '400' : '700' }}>{n.title}</Text><Muted>{n.body}</Muted><Muted>{day(n.created_at)}</Muted></Card>} /></Screen>
}
