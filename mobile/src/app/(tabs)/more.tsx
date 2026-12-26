import { useCallback, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { get, post, day } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Chip, Divider, Empty, ErrorText, Group, Muted, Row, Screen, Section, colors } from '../../components/ui'

export default function More() {
  const { user, signOut } = useSession()
  const [items, setItems] = useState<any[]>([]), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems((await get('/api/notifications')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load notifications.') } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  async function markRead() { try { await post('/api/notifications/read', {}); await load() } catch { /* ignore */ } }
  const initial = (user?.display_name || user?.username || '?').slice(0, 1).toUpperCase(), unread = items.filter((n) => !n.read_at).length
  const link = (icon: any, title: string, to: string, sub?: string) => <Row icon={icon} title={title} sub={sub} onPress={() => router.push(to as never)} />
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 50 }}>
    <View style={{ alignItems: 'center', marginVertical: 14 }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: colors.card2, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.red }}><Text style={{ color: colors.text, fontSize: 34, fontWeight: '800' }}>{initial}</Text></View>
      <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 12 }}>{user?.display_name || user?.username}</Text>
      <Muted>@{user?.username} · {user?.email}</Muted><View style={{ height: 8 }} /><Chip text={user?.membership ? `${user.role} · member` : String(user?.role)} tone={user?.membership ? 'green' : 'muted'} />
    </View>
    <Section>Money</Section>
    <Group>{link('cash-outline', 'Royalties & payouts', '/royalties')}<Divider />{link('business-outline', 'Bank accounts', '/bank')}</Group>
    <Section>Account</Section>
    <Group>{link('person-outline', 'Profile & security', '/profile')}<Divider />{link('document-text-outline', 'Contracts', '/contracts')}<Divider />{link('gift-outline', 'Referrals', '/referrals')}<Divider />{link('chatbubbles-outline', 'Support', '/support')}</Group>
    <Section action={unread ? 'Mark all read' : undefined} onAction={() => void markRead()}>{unread ? `Notifications · ${unread}` : 'Notifications'}</Section>
    <ErrorText>{err}</ErrorText>
    {items.length === 0 ? <Empty icon="notifications-off-outline">No notifications yet.</Empty> : <Group>{items.slice(0, 12).map((n, i) => <View key={n.id}>{i > 0 && <Divider />}<Row icon={n.read_at ? 'notifications-outline' : 'notifications'} title={n.title} sub={`${n.body} · ${day(n.created_at)}`} right={n.read_at ? <View /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red }} />} /></View>)}</Group>}
    <View style={{ height: 10 }} /><Button title="Sign out" kind="ghost" onPress={() => void signOut()} />
  </ScrollView></Screen>
}
