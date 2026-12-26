import { useCallback, useState } from 'react'
import { Alert, RefreshControl, ScrollView, Switch, Text, View } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { get, post, patch, put, del, day } from '../../lib/api'
import { pick, uploadRelease } from '../../lib/upload'
import { useSession } from '../../lib/session'
import { Button, Card, Center, Chip, Cover, ErrorText, H1, Input, Muted, Screen, colors } from '../../components/ui'

const RIGHTS_VERSION = 'release-rights-v1' // must equal lib/rights-consent.ts on the server
const RIGHTS_TEXT = 'I confirm that I own or control the rights to this release, including the sound recording, compositions, artwork, and necessary contributor permissions, and that I authorize its distribution through the stores I select.'
const EDITABLE = ['draft', 'needs_changes']
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
const Label = ({ children }: { children: string }) => <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6, marginBottom: 4 }}>{children}</Text>

export default function ReleaseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), { user, refresh } = useSession()
  const [r, setR] = useState<any>(null), [stores, setStores] = useState<any[]>([]), [balance, setBalance] = useState(0)
  const [f, setF] = useState<any>({}), [sel, setSel] = useState<Set<string>>(new Set()), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const [rel, st, w] = await Promise.all([get(`/api/releases/${id}`), get('/api/stores'), get('/api/kc/wallet')])
      setR(rel.release); setStores(st.items ?? []); setBalance(w.balance)
      const x = rel.release
      setF({ title: x.title, primary: (x.primary_artists ?? []).join(', '), featured: (x.featured_artists ?? []).join(', '), genre: x.genre ?? '', language: x.language ?? '', date: x.release_date ?? '', label: x.label_name ?? '', p: x.p_line ?? '', c: x.c_line ?? '', explicit: !!x.explicit })
      setSel(new Set((x.stores ?? []).map((s: any) => s.id)))
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') }
  }, [id])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setErr(null); setNote(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(null) } }
  if (!r) return <Screen><ErrorText>{err}</ErrorText>{err ? null : <Center />}</Screen>
  const editable = EDITABLE.includes(r.status), cost = r.tracks.length, short = cost > balance

  const saveDetails = () => run('details', async () => {
    await patch(`/api/releases/${id}`, { title: f.title, primary_artists: list(f.primary), featured_artists: list(f.featured), genre: f.genre || null, language: f.language || null, release_date: f.date || null, label_name: f.label || null, p_line: f.p || null, c_line: f.c || null, explicit: f.explicit })
    setNote('Saved.'); await load()
  })
  const setArtwork = () => run('art', async () => {
    const p = await pick('artwork'); if (!p) return
    const fileId = await uploadRelease('artwork', p); await patch(`/api/releases/${id}`, { artwork_file_id: fileId }); setNote('Artwork uploaded.'); await load()
  })
  const addTrack = () => run('track', async () => {
    const p = await pick('audio'); if (!p) return
    const fileId = await uploadRelease('audio', p)
    const t = await post(`/api/releases/${id}/tracks`, { file_id: fileId, title: p.name.replace(/\.[^.]+$/, '') })
    // Default: the uploader owns 100%. Change it below if there are collaborators.
    if (user) await put(`/api/tracks/${t.track?.id ?? t.id}/splits`, { splits: [{ invitee: user.username, bps: 10000 }] }).catch(() => undefined)
    await load()
  })
  const saveStores = () => run('stores', async () => { await patch(`/api/releases/${id}`, { stores: [...sel] }); setNote('Stores saved.'); await load() })
  const setRights = (v: boolean) => run('rights', async () => { await patch(`/api/releases/${id}`, v ? { rights_accepted: true, rights_version: RIGHTS_VERSION } : { rights_accepted: false }); await load() })
  const submit = () => run('submit', async () => {
    const out = await post(`/api/releases/${id}/pay-kc`); void out; await refresh(); setNote('Submitted for review.'); await load()
  })
  const remove = () => Alert.alert('Delete draft?', 'This cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run('del', async () => { await del(`/api/releases/${id}`); router.back() }) }])

  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} tintColor={colors.red} />}>
    <View style={{ alignItems: 'center', marginBottom: 16 }}><Cover uri={r.artwork_url} size={220} radius={20} /><Text style={{ color: colors.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.6, marginTop: 16, textAlign: 'center' }}>{r.title}</Text><Muted>{(r.primary_artists ?? []).join(', ')}</Muted></View><View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }}><Chip text={String(r.status).replace('_', ' ')} tone={r.status === 'needs_changes' ? 'red' : r.status === 'live' ? 'green' : 'amber'} /><Chip text={String(r.type).toUpperCase()} /></View>
    {r.staff_note ? <Card><Text style={{ color: colors.amber, fontWeight: '600' }}>Note from review</Text><Muted>{r.staff_note}</Muted></Card> : null}
    <ErrorText>{err}</ErrorText>{note ? <Muted>{note}</Muted> : null}

    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Details</Text>
      <Label>Title</Label><Input value={f.title} onChangeText={(v) => setF({ ...f, title: v })} editable={editable} autoCapitalize="words" />
      <Label>Primary artists (comma separated)</Label><Input value={f.primary} onChangeText={(v) => setF({ ...f, primary: v })} editable={editable} />
      <Label>Featured artists</Label><Input value={f.featured} onChangeText={(v) => setF({ ...f, featured: v })} editable={editable} />
      <Label>Genre</Label><Input value={f.genre} onChangeText={(v) => setF({ ...f, genre: v })} editable={editable} />
      <Label>Language</Label><Input value={f.language} onChangeText={(v) => setF({ ...f, language: v })} editable={editable} />
      <Label>Release date (YYYY-MM-DD, at least a week out)</Label><Input value={f.date} onChangeText={(v) => setF({ ...f, date: v })} editable={editable} keyboardType="numbers-and-punctuation" />
      <Label>Label name</Label><Input value={f.label} onChangeText={(v) => setF({ ...f, label: v })} editable={editable} />
      <Label>℗ line</Label><Input value={f.p} onChangeText={(v) => setF({ ...f, p: v })} editable={editable} />
      <Label>© line</Label><Input value={f.c} onChangeText={(v) => setF({ ...f, c: v })} editable={editable} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 8 }}><Text style={{ color: colors.text }}>Explicit content</Text><Switch value={f.explicit} onValueChange={(v) => setF({ ...f, explicit: v })} disabled={!editable} /></View>
      {editable ? <Button title="Save details" onPress={() => void saveDetails()} busy={busy === 'details'} /> : null}</Card>

    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Artwork</Text><Muted>{r.artwork_name ? `${r.artwork_name}${r.artwork_valid ? ' · verified' : ' · not verified'}` : 'JPG or PNG, 3000 × 3000.'}</Muted>
      {editable ? <Button title={r.artwork_name ? 'Replace artwork' : 'Upload artwork'} kind="ghost" onPress={() => void setArtwork()} busy={busy === 'art'} /> : null}</Card>

    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Tracks ({r.tracks.length})</Text>
      {r.tracks.length === 0 ? <Muted>WAV or FLAC files only.</Muted> : null}
      {r.tracks.map((t: any) => <TrackRow key={t.id} t={t} editable={editable} onChanged={load} onError={setErr} />)}
      {editable ? <Button title="Add track (WAV / FLAC)" kind="ghost" onPress={() => void addTrack()} busy={busy === 'track'} /> : null}</Card>

    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Stores</Text>
      {stores.map((s) => <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }}><Text style={{ color: colors.text }}>{s.name}</Text><Switch value={sel.has(s.id)} disabled={!editable} onValueChange={(v) => { const n = new Set(sel); if (v) n.add(s.id); else n.delete(s.id); setSel(n) }} /></View>)}
      {editable ? <Button title="Save stores" kind="ghost" onPress={() => void saveStores()} busy={busy === 'stores'} /> : null}</Card>

    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Rights</Text><Muted>{RIGHTS_TEXT}</Muted>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}><Text style={{ color: colors.text }}>I confirm</Text><Switch value={!!r.rights_accepted} disabled={!editable || busy === 'rights'} onValueChange={(v) => void setRights(v)} /></View></Card>

    {editable ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Submit</Text>
      <Muted>{cost} track{cost === 1 ? '' : 's'} = {cost} KC. Your balance: {balance} KC.</Muted>
      {short ? <Button title="Get more KC" kind="ghost" onPress={() => router.push('/(tabs)/wallet')} /> : null}
      <Button title={`Pay ${cost} KC & submit`} onPress={() => void submit()} busy={busy === 'submit'} disabled={cost === 0 || short} />
      <Text style={{ height: 8 }} /><Button title="Delete draft" kind="ghost" onPress={remove} /></Card> : <Card><Muted>{r.submitted_at ? `Submitted ${day(r.submitted_at)}.` : ''} This release can't be edited in its current status.</Muted></Card>}

    {r.events?.length ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Activity</Text>{r.events.slice(0, 15).map((e: any) => <Muted key={e.id}>{day(e.created_at)} · {e.note || e.kind}</Muted>)}</Card> : null}
  </ScrollView></Screen>
}

function TrackRow({ t, editable, onChanged, onError }: { t: any; editable: boolean; onChanged: () => Promise<void>; onError: (m: string | null) => void }) {
  const [open, setOpen] = useState(false), [title, setTitle] = useState(t.title), [writers, setWriters] = useState((t.songwriters ?? []).map((w: any) => w.name).join(', ')), [busy, setBusy] = useState(false)
  const { user } = useSession()
  const mine = (t.splits ?? []).length === 1 && t.splits[0].holder_user_id === user?.id
  const [splitText, setSplitText] = useState(mine && user ? `${user.username} 100` : '')
  const total = (t.splits ?? []).reduce((a: number, s: any) => a + s.bps, 0)
  const save = async () => { setBusy(true); onError(null); try { await patch(`/api/tracks/${t.id}`, { title, songwriters: list(writers).map((name) => ({ name })) })
      if (splitText.trim()) {
        const rows = splitText.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(\S+)\s+(\d+(?:\.\d{1,2})?)%?$/); if (!m) throw new Error(`Use "username 50" on each line: ${l}`); return { invitee: m[1], bps: Math.round(Number(m[2]) * 100) } })
        if (rows.reduce((a, x) => a + x.bps, 0) !== 10000) throw new Error('Splits must add up to exactly 100%.')
        await put(`/api/tracks/${t.id}/splits`, { splits: rows })
      }
      await onChanged(); setOpen(false) } catch (e) { onError(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) } }
  const remove = async () => { try { await del(`/api/tracks/${t.id}`); await onChanged() } catch (e) { onError(e instanceof Error ? e.message : 'Could not remove.') } }
  return <View style={{ borderTopColor: colors.line, borderTopWidth: 1, paddingVertical: 8 }}>
    <Text style={{ color: colors.text }}>{t.position}. {t.title}</Text><Muted>{t.audio_name ?? 'No audio'} · splits {(total / 100).toFixed(2)}%{total !== 10000 ? ' (must be 100%)' : ''}</Muted>
    {editable ? <View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><Button title={open ? 'Close' : 'Edit'} kind="ghost" onPress={() => setOpen(!open)} /></View><View style={{ flex: 1 }}><Button title="Remove" kind="ghost" onPress={() => void remove()} /></View></View> : null}
    {open ? <View><Label>Title</Label><Input value={title} onChangeText={setTitle} autoCapitalize="words" />
      <Label>Songwriters, full legal names (comma separated)</Label><Input value={writers} onChangeText={setWriters} autoCapitalize="words" />
 <Label>Splits: one per line, "username-or-email percent"</Label><Input value={splitText} onChangeText={setSplitText} multiline style={{ minHeight: 70 }} placeholder={'you 60\nproducer@email.com 40'} />
      <Button title="Save track" onPress={() => void save()} busy={busy} /></View> : null}
  </View>
}
