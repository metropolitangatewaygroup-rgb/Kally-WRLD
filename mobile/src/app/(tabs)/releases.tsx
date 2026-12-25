import { useCallback, useState } from 'react'
import { FlatList, RefreshControl, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { Pressable } from 'react-native'
import { get, day } from '../../lib/api'
import { Button, Card, Chip, ErrorText, Muted, Screen, colors } from '../../components/ui'

const tone = (s: string) => (['live', 'approved', 'distributing'].includes(s) ? 'green' : ['needs_changes', 'rejected', 'takedown'].includes(s) ? 'red' : s === 'in_review' ? 'amber' : 'muted') as 'green' | 'red' | 'amber' | 'muted'

export default function Releases() {
  const [items, setItems] = useState<any[] | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const load = useCallback(async () => { setBusy(true); setErr(null); try { setItems((await get('/api/releases')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } finally { setBusy(false) } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  return <Screen pad={false}><FlatList data={items ?? []} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 16 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} tintColor={colors.red} />}
    ListHeaderComponent={<View style={{ marginBottom: 12 }}><ErrorText>{err}</ErrorText><Button title="New release" onPress={() => router.push('/release/new')} /></View>}
    ListEmptyComponent={items ? <Muted>No releases yet.</Muted> : undefined}
    renderItem={({ item: r }) => <Pressable onPress={() => router.push(`/release/${r.id}`)}><Card><Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{r.title}</Text><Muted>{String(r.type).toUpperCase()} · {r.release_date ? day(r.release_date) : 'No date'}</Muted><Chip text={String(r.status).replace('_', ' ')} tone={tone(r.status)} />{r.staff_note ? <Muted>Note from review: {r.staff_note}</Muted> : null}</Card></Pressable>} /></Screen>
}
