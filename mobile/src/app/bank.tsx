import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, post, del } from '../lib/api'
import { Button, Card, CardTitle, ErrorText, H1, Input, Muted, Screen, colors } from '../components/ui'

export default function Bank() {
  const [items, setItems] = useState<any[]>([]), [banks, setBanks] = useState<any[]>([]), [q, setQ] = useState(''), [bank, setBank] = useState<any>(null), [num, setNum] = useState('')
  const [name, setName] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems((await get('/api/bank-accounts')).items ?? []) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  useEffect(() => { get('/api/banks').then((r) => setBanks(r.items ?? [])).catch(() => undefined) }, [])
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setErr(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(null) } }
  const matches = q.length >= 2 && !bank ? banks.filter((b) => b.name.toLowerCase().includes(q.toLowerCase())).slice(0, 6) : []
  const resolve = () => run('resolve', async () => { const r = await post('/api/bank-accounts/resolve', { account_number: num, bank_code: bank.code }); setName(r.account_name) })
  const add = () => run('add', async () => { await post('/api/bank-accounts', { account_number: num, bank_code: bank.code }); setNum(''); setBank(null); setQ(''); setName(null); await load() })
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
    <H1>Bank accounts</H1><ErrorText>{err}</ErrorText>
    {items.map((b) => <Card key={b.id}><CardTitle icon="card-outline">{`${b.bank_name} ····${b.account_last4 ?? String(b.account_number ?? '').slice(-4)}`}</CardTitle><Muted>{b.account_name}{b.verified ? '' : ' · not verified'}</Muted><Button title="Remove" kind="ghost" onPress={() => void run('del', async () => { await del(`/api/bank-accounts/${b.id}`); await load() })} /></Card>)}
    <Card><CardTitle icon="business-outline">Add account</CardTitle>
      {bank ? <Pressable onPress={() => { setBank(null); setName(null) }}><Text style={{ color: colors.text, marginVertical: 6 }}>{bank.name}  (change)</Text></Pressable> : <Input placeholder="Search your bank" value={q} onChangeText={setQ} />}
      {matches.map((b) => <Pressable key={b.code} onPress={() => { setBank(b); setQ('') }}><Text style={{ color: colors.text, paddingVertical: 8 }}>{b.name}</Text></Pressable>)}
      <Input placeholder="10-digit account number" value={num} onChangeText={(v) => { setNum(v.replace(/\D/g, '').slice(0, 10)); setName(null) }} keyboardType="number-pad" />
      {name ? <View><Muted>Account name</Muted><Text style={{ color: colors.green, marginBottom: 8 }}>{name}</Text><Button title="Confirm and save" onPress={() => void add()} busy={busy === 'add'} /></View> : <Button title="Verify account" onPress={() => void resolve()} busy={busy === 'resolve'} disabled={!bank || num.length !== 10} />}</Card>
  </ScrollView></Screen>
}
