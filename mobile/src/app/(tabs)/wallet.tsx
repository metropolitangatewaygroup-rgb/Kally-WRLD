import { useCallback, useState } from 'react'
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, day } from '../../lib/api'
import { iapLogin, loadOffers, buy, restore, type Offer } from '../../lib/iap'
import { useSession } from '../../lib/session'
import { Button, Card, ErrorText, H1, Muted, Screen, colors } from '../../components/ui'

const REASON: Record<string, string> = { purchase: 'Bought KC', membership_grant: 'Membership KC', spend: 'Release submitted', refund: 'Refund', royalty_conversion: 'Royalties converted', promo: 'Added by Kally', adjustment: 'Adjustment', expiry: 'Expired' }

export default function Wallet() {
  const { user, refresh } = useSession()
  const [offers, setOffers] = useState<Offer[]>([]), [busy, setBusy] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  const [w, setW] = useState<any>(null), [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => { setErr(null); try { setW(await get('/api/kc/wallet')); await refresh(); if (user) { await iapLogin(user.id); setOffers((await loadOffers()).offers) } } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load.') } }, [refresh, user?.id])
  useFocusEffect(useCallback(() => { void load() }, [load]))

  const purchase = async (o: Offer) => {
    setBusy(o.product_id); setNote(null); setErr(null)
    try {
      const r = await buy(o, { balance: w.balance, hasMembership: !!w.membership })
      if (r === 'credited') { setNote('Done. Your wallet is updated.'); await load() }
      else if (r === 'pending') setNote('Payment received by the store. Your KC will appear shortly. Pull down to refresh.')
    } catch (e) { setErr(e instanceof Error ? e.message : 'Purchase failed.') } finally { setBusy(null) }
  }
  const doRestore = async () => { try { await restore(); Alert.alert('Restore requested', 'Pull down to refresh your wallet in a minute.') } catch (e) { setErr(e instanceof Error ? e.message : 'Restore failed.') } }
  const packs = offers.filter((o) => o.kind === 'kc_pack').sort((a, b) => (a.kc_qty ?? 0) - (b.kc_qty ?? 0)), plans = offers.filter((o) => o.kind === 'membership')
  if (!w) return <Screen><ErrorText>{err}</ErrorText><Muted>{err ? '' : 'Loading…'}</Muted></Screen>
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} tintColor={colors.red} />}>
    <H1>KC wallet</H1><Muted>1 KC pays for one track.</Muted>
    <Text style={{ height: 12 }} /><ErrorText>{err}</ErrorText>
    <Card><Muted>Balance</Muted><Text style={{ color: colors.text, fontSize: 34, fontWeight: '700' }}>{w.balance} KC</Text>
      {w.lots.map((l: any) => <Muted key={l.id}>{l.remaining} KC · {l.source === 'membership' ? 'membership' : l.source} · {l.expires_at ? `expires ${day(l.expires_at)}` : 'never expires'}</Muted>)}</Card>
    <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Membership</Text>
      <Muted>{w.membership ? `Active ${w.membership.period} plan until ${day(w.membership.expires_at)}. Assistant and dashboard unlocked.` : 'No active membership.'}</Muted></Card>
    {note ? <Muted>{note}</Muted> : null}
    {packs.length + plans.length === 0 ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Add KC</Text><Muted>Purchases are not available in the app yet.</Muted></Card> : <>
      {packs.length ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Add KC</Text>
        {packs.map((o) => <Button key={o.product_id} title={`${o.kc_qty} KC · ${o.store.priceString}`} onPress={() => void purchase(o)} disabled={!!busy} />)}</Card> : null}
      {plans.length ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Membership</Text><Muted>Includes KC, the Kally assistant and the dashboard. Renews until cancelled in your store account.</Muted>
        {plans.map((o) => <Button key={o.product_id} title={`${o.period === 'annual' ? 'Annual' : 'Monthly'} · ${o.store.priceString}`} kind="ghost" onPress={() => void purchase(o)} disabled={!!busy} />)}</Card> : null}
      <Button title="Restore purchases" kind="ghost" onPress={() => void doRestore()} /></>}
    <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 8 }}>History</Text>
    {w.ledger.length === 0 ? <Muted>No activity yet.</Muted> : w.ledger.map((l: any) => <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomColor: colors.line, borderBottomWidth: 1 }}><View style={{ flex: 1, paddingRight: 8 }}><Text style={{ color: colors.text }}>{REASON[l.reason] ?? l.reason}</Text><Muted>{day(l.created_at)}{l.memo ? ` · ${l.memo}` : ''}</Muted></View><Text style={{ color: l.delta > 0 ? colors.green : colors.text, fontWeight: '600' }}>{l.delta > 0 ? `+${l.delta}` : l.delta}</Text></View>)}
  </ScrollView></Screen>
}
