import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native'
import { Link } from 'expo-router'
import { useSession } from '../../lib/session'
import { AuthHero, BannerHero, Button, ErrorText, H1, Input, Muted, Screen, colors } from '../../components/ui'

export default function Login() {
  const { signIn } = useSession()
  const [id, setId] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  async function submit() { setBusy(true); setErr(null); try { await signIn(id.trim(), pw) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not sign in.') } finally { setBusy(false) } }
  return <Screen pad={false}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}><ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled"><BannerHero><AuthHero /></BannerHero><View style={{ padding: 20 }}>
    <H1>Welcome back</H1><Muted>Sign in with your username or email.</Muted>
    <Text style={{ height: 16 }} />
    <Input placeholder="Username or email" value={id} onChangeText={setId} keyboardType="email-address" textContentType="username" autoComplete="username" />
    <Input placeholder="Password" value={pw} onChangeText={setPw} secureTextEntry textContentType="password" autoComplete="current-password" onSubmitEditing={() => void submit()} />
    <ErrorText>{err}</ErrorText>
    <Button title="Sign in" onPress={() => void submit()} busy={busy} disabled={!id.trim() || !pw} />
    <Text style={{ height: 14 }} />
    <Link href="/(auth)/forgot" style={{ color: colors.muted, textAlign: 'center', marginBottom: 10 }}>Forgot your password?</Link>
    <Link href="/(auth)/signup" style={{ color: colors.muted, textAlign: 'center' }}>New here? Create an account with your invite code</Link>
  </View></ScrollView></KeyboardAvoidingView></Screen>
}
