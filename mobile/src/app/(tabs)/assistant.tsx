import { useCallback, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { get, requestText } from '../../lib/api'
import { Button, Center, Empty, Input, KWLoader, Screen, colors } from '../../components/ui'

type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean }
const SUGGESTIONS = ['What do I need before submitting a release?', 'How should I plan a release rollout?', 'Explain how royalty statements work', 'Tips for a release-day marketing checklist']

export default function Assistant() {
  const router = useRouter()
  const [member, setMember] = useState<boolean | null>(null), [msgs, setMsgs] = useState<Msg[]>([]), [text, setText] = useState(''), [busy, setBusy] = useState(false)
  const list = useRef<FlatList<Msg>>(null)
  const toEnd = () => setTimeout(() => list.current?.scrollToEnd({ animated: true }), 60)
  useFocusEffect(useCallback(() => { void get('/api/kc/wallet').then((w) => setMember(!!w.entitlements?.assistant)).catch(() => setMember(false)) }, []))

  async function send(override?: string) {
    const content = (override ?? text).trim(); if (!content || busy) return
    const history = msgs.filter((m) => !m.error)
    const next: Msg[] = [...history, { role: 'user', content }]
    setMsgs(next); setText(''); setBusy(true); toEnd()
    try {
      const raw = (await requestText('POST', '/api/assistant/chat', { messages: next.slice(-10).map(({ role, content: c }) => ({ role, content: c })) })).trim()
      setMsgs([...next, raw ? { role: 'assistant', content: raw } : { role: 'assistant', content: 'No answer came back. Please try again.', error: true }])
    } catch (e) {
      setMsgs([...next, { role: 'assistant', content: e instanceof Error ? e.message : 'The assistant is unavailable right now.', error: true }])
    } finally { setBusy(false); toEnd() }
  }

  if (member === null) return <Screen><Center /></Screen>
  if (!member) return <Screen><Empty icon="sparkles-outline">The Kally assistant is part of membership: release planning, royalties and marketing help on demand.</Empty><Button title="Join membership" icon="diamond-outline" onPress={() => router.push('/(tabs)/wallet')} /></Screen>

  const bubble = (m: Msg) => ({
    alignSelf: m.role === 'user' ? 'flex-end' as const : 'flex-start' as const, maxWidth: '88%',
    backgroundColor: m.role === 'user' ? colors.red : m.error ? '#2a1414' : colors.card,
    borderWidth: m.error ? 1 : 0, borderColor: '#5c2323',
    borderRadius: 20, borderBottomRightRadius: m.role === 'user' ? 6 : 20, borderBottomLeftRadius: m.role === 'user' ? 20 : 6, paddingHorizontal: 14, paddingVertical: 11,
  })
  return <Screen pad={false}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
    <FlatList ref={list} data={msgs} keyExtractor={(_, i) => String(i)} contentContainerStyle={{ padding: 16, gap: 10, flexGrow: 1 }} keyboardShouldPersistTaps="handled"
      ListEmptyComponent={<View style={{ gap: 10 }}>
        <Empty icon="sparkles-outline">Ask about releases, royalties or how Kally works. It can’t see your live account data.</Empty>
        {SUGGESTIONS.map((q) => <Pressable key={q} onPress={() => void send(q)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: 16, padding: 14 }}><Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.red} /><Text style={{ color: colors.text, flex: 1, fontSize: 14 }}>{q}</Text></Pressable>)}
      </View>}
      ListFooterComponent={busy ? <View style={{ alignSelf: 'flex-start', backgroundColor: colors.card, borderRadius: 20, borderBottomLeftRadius: 6, paddingHorizontal: 14, paddingVertical: 8, marginTop: 10 }}><KWLoader size={28} /></View> : undefined}
      renderItem={({ item }) => <View style={bubble(item)}>
        {item.error ? <Ionicons name="alert-circle-outline" size={16} color="#ff8a8a" style={{ marginBottom: 4 }} /> : null}
        <Text selectable style={{ color: colors.text, lineHeight: 21, fontSize: 15 }}>{item.content}</Text>
      </View>} />
    <View style={{ padding: 12, borderTopColor: colors.line, borderTopWidth: 1, gap: 8 }}>
      <Input value={text} onChangeText={setText} placeholder="Message" autoCapitalize="sentences" multiline style={{ marginBottom: 0, maxHeight: 100 }} />
      <Button title="Send" busy={busy} onPress={() => void send()} disabled={!text.trim()} />
    </View>
  </KeyboardAvoidingView></Screen>
}
