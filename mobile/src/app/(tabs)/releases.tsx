import { useCallback, useMemo, useState } from 'react'
import { FlatList, RefreshControl, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { get, day } from '../../lib/api'
import { Button, Center, Chip, Cover, Empty, ErrorText, H1, Muted, Pills, Row, Screen, colors } from '../../components/ui'

const tone = (s: string) => (['live', 'approved', 'distributing'].includes(s) ? 'green' : ['needs_changes', 'rejected', 'takedown'].includes(s) ? 'red' : s === 'in_review' ? 'amber' : 'muted') as 'green' | 'red' | 'amber' | 'muted'
const FILTERS = [['all', 'All'], ['live', 'Live'], ['review', 'In review'], ['draft', 'Drafts']] as const
type F = (typeof FILTERS)[number][0]
const match = (f: F, s: string) => f === 'all' || (f === 'live' && ['live', 'distributing', 'approved'].includes(s)) || (f === 'review' && ['in_review', 'needs_changes'].includes(s)) || (f === 'draft' && s === 'draft')

export default function Releases() {
  const [items, setItems] = useState<any[] | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [f, setF] = useState<F>('all')
  const load = useCallback(async () => { setBusy(true); setErr(null); try { setItems((await get('/api/releases')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } finally { setBusy(false) } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const shown = useMemo(() => (items ?? []).filter((r) => match(f, r.status)), [items, f])
  return <Screen pad={false}><FlatList data={shown} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} tintColor={colors.red} />}
    ListHeaderComponent={<View style={{ marginBottom: 6 }}><H1>Releases</H1><Muted>Everything you've put out, and what's on its way.</Muted><View style={{ height: 14 }} /><Button title="+  New release" onPress={() => router.push('/release/new')} /><View style={{ height: 16 }} /><ErrorText>{err}</ErrorText><Pills items={FILTERS} value={f} onChange={setF} /></View>}
    ListEmptyComponent={items ? <Empty icon="disc-outline">{f === 'all' ? 'No releases yet. Tap "New release" to put your first song out.' : 'Nothing in this view.'}</Empty> : <Center />}
    renderItem={({ item: r }) => <Row lead={<Cover uri={r.artwork_url} size={68} radius={14} />} title={r.title} sub={`${String(r.type).toUpperCase()} · ${r.release_date ? day(r.release_date) : 'No date'}`} onPress={() => router.push(`/release/${r.id}`)}
      right={<View style={{ alignItems: 'flex-end', gap: 6 }}><Chip text={String(r.status).replace('_', ' ')} tone={tone(r.status)} />{r.staff_note ? <Text style={{ color: colors.amber, fontSize: 11 }}>Note from review</Text> : null}</View>} />} /></Screen>
}
