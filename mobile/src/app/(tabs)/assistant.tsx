import { useCallback, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Platform, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { get, requestText } from '../../lib/api'
import { Center, Button, Input, Muted, Screen, colors } from '../../components/ui'

type Msg = { role: 'user' | 'assistant'; content: string }

export default function Assistant() {
  const [member, setMember] = useState<boolean | null>(null), [msgs, setMsgs] = useState<Msg[]>([]), [text, setText] = useState(''), [busy, setBusy] = useState(false), list = useRef<FlatList<Msg>>(null)
  useFocusEffect(useCallback(() => { void get('/api/kc/wallet').then((w) => setMember(!!w.entitlements?.assistant)).catch(() => setMember(false)) }, []))
  async function send() {
    const content = text.trim(); if (!content || busy) return
    const next: Msg[] = [...msgs, { role: 'user', content }]; setMsgs(next); setText(''); setBusy(true)
    try {
      const raw = await requestText('POST', '/api/assistant/chat', { messages: next.slice(-10) })
      setMsgs([...next, { role: 'assistant', content: raw.trim() || 'No answer came back. Try again.' }])
    } catch (e) { setMsgs([...next, { role: 'assistant', content: e instanceof Error ? e.message : 'The assistant is unavailable right now.' }]) } finally { setBusy(false); setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50) }
  }
  if (member === null) return <Screen><Center /></Screen>
  if (!member) return <Screen><Text style={{ color: colors.text, fontSize: 18, fontWeight: '600' }}>Kally assistant</Text><Muted>The assistant is part of Kally membership. Open the Wallet tab to join.</Muted></Screen>
  return <Screen pad={false}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
    <FlatList ref={list} data={msgs} keyExtractor={(_, i) => String(i)} contentContainerStyle={{ padding: 16, gap: 10 }} ListEmptyComponent={<Muted>Ask about releases, royalties or how Kally works.</Muted>}
      renderItem={({ item }) => <View style={{ alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', backgroundColor: item.role === 'user' ? colors.red : colors.card, borderRadius: 20, borderBottomRightRadius: item.role === 'user' ? 6 : 20, borderBottomLeftRadius: item.role === 'user' ? 20 : 6, paddingHorizontal: 14, paddingVertical: 11 }}><Text style={{ color: colors.text, lineHeight: 21, fontSize: 15 }}>{item.content}</Text></View>} />
    <View style={{ padding: 12, borderTopColor: colors.line, borderTopWidth: 1, gap: 8 }}><Input value={text} onChangeText={setText} placeholder="Message" autoCapitalize="sentences" multiline style={{ marginBottom: 0, maxHeight: 100 }} /><Button title="Send" busy={busy} onPress={() => void send()} disabled={!text.trim()} /></View>
  </KeyboardAvoidingView></Screen>
}
