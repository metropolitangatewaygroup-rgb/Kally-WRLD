import { useCallback, useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { get, post, day, money } from '../lib/api'
import { Button, Card, Chip, ErrorText, H1, Input, Muted, Screen, colors } from '../components/ui'

const newKey = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
export default function Royalties() {
  const [s, setS] = useState<any>(null), [ledger, setLedger] = useState<any[]>([]), [payouts, setPayouts] = useState<any[]>([]), [banks, setBanks] = useState<any[]>([]), [per, setPer] = useState<number | null>(null)
  const [amt, setAmt] = useState(''), [bankId, setBankId] = useState<string | null>(null), [kc, setKc] = useState(''), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  const [convKey, setConvKey] = useState(newKey), [payKey] = useState(newKey)
  const load = useCallback(async () => {
    setErr(null)
    try {
      const [sum, led, po, ba] = await Promise.all([get('/api/royalties/summary'), get('/api/royalties/ledger'), get('/api/payouts'), get('/api/bank-accounts')])
      setS(sum); setLedger((led.items ?? []).slice(0, 50)); setPayouts(po.items ?? []); setBanks(ba.items ?? [])
      setBankId((cur) => cur ?? (ba.items ?? []).find((b: any) => b.verified)?.id ?? null)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setErr(null); setNote(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(null) } }
  const withdraw = () => run('po', async () => {
    const cents = Math.round(Number(amt) * 100); if (!Number.isFinite(cents) || cents <= 0) throw new Error('Enter an amount in USD.'); if (!bankId) throw new Error('Add and verify a bank account first.')
    await post('/api/payouts', { amount_cents: cents, bank_account_id: bankId }); setAmt(''); setNote('Payout requested.'); await load()
  })
  const convert = () => run('kc', async () => {
    const n = Number(kc); if (!Number.isInteger(n) || n < 1) throw new Error('Enter a whole number of KC.')
    await post('/api/kc/convert', { kc: n, confirm: true, idempotency_key: convKey }); setKc(''); setConvKey(newKey()); setNote(`Converted ${n} KC.`); await load()
  })
  void per; void setPer
  if (!s) return <Screen><ErrorText>{err}</ErrorText><Muted>{err ? '' : 'Loading…'}</Muted></Screen>
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} tintColor={colors.red} />}>
    <H1>Royalties</H1><ErrorText>{err}</ErrorText>{note ? <Muted>{note}</Muted> : null}
    <Card><Muted>Available balance</Muted><Text style={{ color: colors.text, fontSize: 32, fontWeight: '700' }}>{money(s.balance_cents, 'USD')}</Text>
      {s.fx_rate ? <Muted>≈ {money(s.ngn_kobo, 'NGN')} at ₦{s.fx_rate}/$ (as of {day(s.fx_effective_at)})</Muted> : <Muted>Payouts open once an exchange rate is set.</Muted>}</Card>
    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Withdraw to bank</Text>
      {banks.filter((b) => b.verified).length === 0 ? <Muted>Add a bank account first.</Muted> : banks.filter((b) => b.verified).map((b) => <Button key={b.id} title={`${b.bank_name} ····${b.account_last4 ?? String(b.account_number ?? '').slice(-4)}${bankId === b.id ? '  ✓' : ''}`} kind="ghost" onPress={() => setBankId(b.id)} />)}
      <Button title="Manage bank accounts" kind="ghost" onPress={() => router.push('/bank')} />
      <Input placeholder="Amount (USD)" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" />
      <Button title="Request payout" onPress={() => void withdraw()} busy={busy === 'po'} disabled={!amt || !bankId} /></Card>
    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Convert royalties to KC</Text><Muted>Whole KC only, at the current rate. KC bought this way never expires.</Muted>
      <Input placeholder="KC to convert" value={kc} onChangeText={setKc} keyboardType="number-pad" />
      <Button title="Convert" onPress={() => void convert()} busy={busy === 'kc'} disabled={!kc} /></Card>
    <Text style={{ color: colors.text, fontWeight: '600', marginVertical: 8 }}>Payouts</Text>
    {payouts.length === 0 ? <Muted>No payouts yet.</Muted> : payouts.map((p) => <Card key={p.id}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: colors.text }}>{money(p.amount_cents, 'USD')}</Text><Chip text={p.status} tone={p.status === 'paid' ? 'green' : p.status === 'rejected' ? 'red' : 'amber'} /></View><Muted>{p.bank_name} ····{p.account_last4} · {day(p.created_at)}</Muted>{p.note ? <Muted>{p.note}</Muted> : null}</Card>)}
    <Text style={{ color: colors.text, fontWeight: '600', marginVertical: 8 }}>Recent activity</Text>
    {ledger.length === 0 ? <Muted>No royalty activity yet.</Muted> : ledger.map((l) => <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomColor: colors.line, borderBottomWidth: 1 }}><View style={{ flex: 1, paddingRight: 8 }}><Text style={{ color: colors.text }}>{l.kind}{l.store ? ` · ${l.store}` : ''}</Text><Muted>{day(l.created_at)}{l.memo ? ` · ${l.memo}` : ''}</Muted></View><Text style={{ color: l.amount_cents >= 0 ? colors.green : colors.text }}>{money(l.amount_cents, 'USD')}</Text></View>)}
  </ScrollView></Screen>
}
