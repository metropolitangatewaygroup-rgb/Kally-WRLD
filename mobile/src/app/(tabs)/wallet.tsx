import { useCallback, useState } from 'react'
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, day } from '../../lib/api'
import { iapLogin, loadOffers, buy, restore, type Offer } from '../../lib/iap'
import { useSession } from '../../lib/session'
import { Center, Button, Card, Chip, Divider, ErrorText, Group, Hero, Label, Muted, Row, Screen, Section, colors } from '../../components/ui'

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
  if (!w) return <Screen><ErrorText>{err}</ErrorText>{err ? null : <Center />}</Screen>
  return <Screen pad={false}><ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} tintColor={colors.red} />}>
    <Hero><Label>KC balance</Label><Text style={{ color: '#fff', fontSize: 52, fontWeight: '800', letterSpacing: -1.5 }}>{w.balance}<Text style={{ fontSize: 20, fontWeight: '600' }}> KC</Text></Text>
      <Muted>1 KC pays for one track.</Muted>
      <View style={{ marginTop: 10 }}>{w.membership ? <Chip text={`${w.membership.period} member · until ${day(w.membership.expires_at)}`} tone="green" /> : <Chip text="No membership" />}</View></Hero>
    <ErrorText>{err}</ErrorText>
    {w.lots.length ? <><Section>Your KC</Section><Group>{w.lots.map((l: any, i: number) => <View key={l.id}>{i > 0 && <Divider />}<Row icon="layers-outline" title={`${l.remaining} KC`} sub={`${l.source === 'membership' ? 'Membership' : l.source === 'purchase' ? 'Purchased' : l.source} · ${l.expires_at ? `expires ${day(l.expires_at)}` : 'never expires'}`} /></View>)}</Group></> : null}
    {note ? <Muted>{note}</Muted> : null}
    {packs.length + plans.length === 0 ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Add KC</Text><Muted>Purchases are not available in the app yet.</Muted></Card> : <>
      {packs.length ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Add KC</Text>
        {packs.map((o) => <Button key={o.product_id} title={`${o.kc_qty} KC · ${o.store.priceString}`} onPress={() => void purchase(o)} disabled={!!busy} />)}</Card> : null}
      {plans.length ? <Card><Text style={{ color: colors.text, fontWeight: '600' }}>Membership</Text><Muted>Includes KC, the Kally assistant and the dashboard. Renews until cancelled in your store account.</Muted>
        {plans.map((o) => <Button key={o.product_id} title={`${o.period === 'annual' ? 'Annual' : 'Monthly'} · ${o.store.priceString}`} kind="ghost" onPress={() => void purchase(o)} disabled={!!busy} />)}</Card> : null}
      <Button title="Restore purchases" kind="ghost" onPress={() => void doRestore()} /></>}
    <Section>History</Section>
    {w.ledger.length === 0 ? <Muted>No activity yet.</Muted> : <Group>{w.ledger.map((l: any, i: number) => <View key={l.id}>{i > 0 && <Divider />}<Row icon={l.delta > 0 ? 'arrow-down-circle-outline' : 'arrow-up-circle-outline'} title={REASON[l.reason] ?? l.reason} sub={`${day(l.created_at)}${l.memo ? ` · ${l.memo}` : ''}`} right={<Text style={{ color: l.delta > 0 ? colors.green : colors.text, fontWeight: '800', fontSize: 16 }}>{l.delta > 0 ? `+${l.delta}` : l.delta}</Text>} /></View>)}</Group>}
  </ScrollView></Screen>
}
