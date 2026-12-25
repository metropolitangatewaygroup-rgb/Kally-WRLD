import { useState } from 'react'
import { Pressable, Text } from 'react-native'
import { router } from 'expo-router'
import { post } from '../../lib/api'
import { Button, ErrorText, H1, Input, Muted, Screen, colors } from '../../components/ui'

const TYPES = [['single', 'Single · 1-3 tracks'], ['ep', 'EP · 4-7 tracks'], ['album', 'Album · 8-29 tracks']] as const
export default function NewRelease() {
  const [title, setTitle] = useState(''), [type, setType] = useState<'single' | 'ep' | 'album'>('single'), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  async function create() { setBusy(true); setErr(null); try { const r = await post('/api/releases', { type, title: title.trim() }); router.replace(`/release/${r.release.id}`) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not create.') } finally { setBusy(false) } }
  return <Screen><H1>New release</H1><Muted>1 KC pays for one track.</Muted><Text style={{ height: 12 }} />
    <Input placeholder="Release title" value={title} onChangeText={setTitle} autoCapitalize="words" />
    {TYPES.map(([k, label]) => <Pressable key={k} onPress={() => setType(k)} style={{ padding: 14, borderRadius: 10, borderWidth: 1, borderColor: type === k ? colors.red : colors.line, marginBottom: 8 }}><Text style={{ color: colors.text }}>{label}</Text></Pressable>)}
    <ErrorText>{err}</ErrorText><Button title="Create draft" onPress={() => void create()} busy={busy} disabled={!title.trim()} /></Screen>
}
