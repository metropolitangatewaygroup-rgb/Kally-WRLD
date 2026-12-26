import { useCallback, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, post, day } from '../lib/api'
import { Button, Card, CardTitle, Chip, Empty, ErrorText, H1, Input, Muted, Screen, colors } from '../components/ui'

export default function Support() {
  const [items, setItems] = useState<any[]>([]), [subject, setSubject] = useState(''), [msg, setMsg] = useState(''), [reply, setReply] = useState<Record<string, string>>({}), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems((await get('/api/support/tickets')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setErr(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(null) } }
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
    <H1>Support</H1><ErrorText>{err}</ErrorText>
    <Card><CardTitle icon="chatbubble-ellipses-outline">New request</CardTitle><Input placeholder="Subject" value={subject} onChangeText={setSubject} autoCapitalize="sentences" /><Input placeholder="What do you need help with?" value={msg} onChangeText={setMsg} multiline style={{ minHeight: 90 }} autoCapitalize="sentences" />
      <Button title="Send" onPress={() => void run('new', async () => { await post('/api/support/tickets', { subject, message: msg }); setSubject(''); setMsg(''); await load() })} busy={busy === 'new'} disabled={!subject.trim() || !msg.trim()} /></Card>
    {items.length === 0 ? <Empty icon="chatbubbles-outline">No requests yet. We're here when you need us.</Empty> : items.map((t) => <Card key={t.id}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: colors.text, fontWeight: '600', flex: 1 }}>{t.subject}</Text><Chip text={t.status} tone={t.status === 'closed' ? 'muted' : 'amber'} /></View>
      {t.messages.map((m: any) => <View key={m.id} style={{ marginTop: 6 }}><Muted>{m.author} · {day(m.created_at)}</Muted><Text style={{ color: colors.text }}>{m.body}</Text></View>)}
      {t.status !== 'closed' ? <><Input placeholder="Reply" value={reply[t.id] ?? ''} onChangeText={(v) => setReply({ ...reply, [t.id]: v })} multiline autoCapitalize="sentences" /><Button title="Send reply" kind="ghost" onPress={() => void run(t.id, async () => { await post(`/api/support/tickets/${t.id}/messages`, { message: reply[t.id] }); setReply({ ...reply, [t.id]: '' }); await load() })} busy={busy === t.id} disabled={!(reply[t.id] ?? '').trim()} /></> : null}</Card>)}
  </ScrollView></Screen>
}
