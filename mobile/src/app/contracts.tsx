import { useCallback, useState } from 'react'
import { Linking, ScrollView, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, del, day } from '../lib/api'
import { pick, uploadContract } from '../lib/upload'
import { Button, Card, CardTitle, Empty, ErrorText, H1, Muted, Screen, colors } from '../components/ui'

export default function Contracts() {
  const [items, setItems] = useState<any[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems((await get('/api/contracts')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const add = async () => { setBusy(true); setErr(null); try { const p = await pick('pdf'); if (!p) return; await uploadContract(p); await load() } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed.') } finally { setBusy(false) } }
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16 }}>
    <H1>Contracts</H1><Muted>Keep signed agreements (PDF, up to 20 MB) on file.</Muted><ErrorText>{err}</ErrorText>
    <Button title="Upload a contract PDF" onPress={() => void add()} busy={busy} />
    {items.length === 0 ? <Empty icon="document-text-outline">No contracts on file yet.</Empty> : null}
    {items.map((c) => <Card key={c.id}><CardTitle icon="document-attach-outline">{c.filename}</CardTitle><Muted>{day(c.created_at)} · {c.status}</Muted>
      {c.download_url ? <Button title="Open" kind="ghost" onPress={() => void Linking.openURL(c.download_url)} /> : null}
      <Button title="Delete" kind="ghost" onPress={() => void del(`/api/contracts/${c.id}`).then(load).catch((e) => setErr(e.message))} /></Card>)}
  </ScrollView></Screen>
}
