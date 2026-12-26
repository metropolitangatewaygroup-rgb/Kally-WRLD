import { useCallback, useState } from 'react'
import { Share, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get } from '../lib/api'
import { Button, Card, CardTitle, Center, ErrorText, H1, Muted, Screen, colors } from '../components/ui'

export default function Referrals() {
  const [r, setR] = useState<any>(null), [err, setErr] = useState<string | null>(null)
  useFocusEffect(useCallback(() => { get('/api/referrals/me').then(setR).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load.')) }, []))
  return <Screen><H1>Referrals</H1><ErrorText>{err}</ErrorText>
    {r ? <><Card><CardTitle icon="gift-outline">Your code</CardTitle><Text style={{ color: colors.text, fontSize: 24, fontWeight: '700' }}>{r.code}</Text><Muted>{r.link}</Muted>
      <Button title="Share your link" onPress={() => void Share.share({ message: `Join me on Kally: ${r.link}` })} /></Card>
      <Card><CardTitle icon="people-outline">Your network</CardTitle><Muted>Signed up: {r.stats.signups} · Verified: {r.stats.verified} · Paid: {r.stats.converted}</Muted></Card></> : (err ? null : <Center />)}</Screen>
}
