import { useCallback, useState } from 'react'
import { ScrollView, Switch, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, patch, post, put } from '../lib/api'
import { useSession } from '../lib/session'
import { Button, Card, ErrorText, H1, Input, Muted, Screen, colors } from '../components/ui'

export default function Profile() {
  const { user, refresh, signOut } = useSession()
  const [name, setName] = useState(user?.display_name ?? ''), [bio, setBio] = useState(''), [sub, setSub] = useState(false)
  const [cur, setCur] = useState(''), [nw, setNw] = useState(''), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  useFocusEffect(useCallback(() => { get('/api/marketing/preferences').then((m) => setSub(!!m.subscribed)).catch(() => undefined); get('/api/profile').then((p) => { setName(p.user?.display_name ?? ''); setBio(p.user?.bio ?? '') }).catch(() => undefined) }, []))
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setErr(null); setNote(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(null) } }
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
    <H1>Profile & security</H1><ErrorText>{err}</ErrorText>{note ? <Muted>{note}</Muted> : null}
    <Card><Muted>{user?.email} · @{user?.username} · {user?.role}</Muted>
      <Input placeholder="Display name" value={name} onChangeText={setName} autoCapitalize="words" />
      <Input placeholder="Bio" value={bio} onChangeText={setBio} multiline style={{ minHeight: 70 }} />
      <Button title="Save profile" onPress={() => void run('p', async () => { await patch('/api/profile', { display_name: name, bio }); await refresh(); setNote('Saved.') })} busy={busy === 'p'} /></Card>
    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Change password</Text>
      <Input placeholder="Current password" value={cur} onChangeText={setCur} secureTextEntry /><Input placeholder="New password" value={nw} onChangeText={setNw} secureTextEntry />
      <Button title="Change password" onPress={() => void run('pw', async () => { await post('/api/auth/password/change', { current_password: cur, new_password: nw }); setCur(''); setNw(''); setNote('Password changed. Sign in again on your other devices.'); await refresh() })} busy={busy === 'pw'} disabled={!cur || !nw} />
      <Button title="Sign out of all devices" kind="ghost" onPress={() => void run('all', async () => { await post('/api/auth/logout-all'); await signOut() })} /></Card>
    <Card><View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><View style={{ flex: 1, paddingRight: 12 }}><Text style={{ color: colors.text }}>Product updates by email</Text><Muted>Optional. Account and payment emails are always sent.</Muted></View>
      <Switch value={sub} onValueChange={(v) => void run('m', async () => { await put('/api/marketing/preferences', { subscribed: v }); setSub(v) })} /></View></Card>
  </ScrollView></Screen>
}
