import { useState } from 'react'
import { ScrollView, Text } from 'react-native'
import { Link } from 'expo-router'
import { post } from '../../lib/api'
import { useSession } from '../../lib/session'
import { AuthHero, Button, ErrorText, H1, Input, Muted, Screen, colors } from '../../components/ui'

export default function Signup() {
  const { refresh } = useSession()
  const [f, setF] = useState({ email: '', username: '', password: '', invite_code: '' }), [code, setCode] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }))
  async function run(fn: () => Promise<unknown>) { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(false) } }
  const start = () => run(async () => { await post('/api/auth/signup', { ...f, email: f.email.trim().toLowerCase(), username: f.username.trim(), invite_code: f.invite_code.trim().toUpperCase() }); setSent(true) })
  const verify = () => run(async () => { await post('/api/auth/verify-email', { email: f.email.trim().toLowerCase(), code: code.trim() }); await refresh() })
  return <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
    <AuthHero /> <H1>{sent ? 'Check your email' : 'Create your account'}</H1>
    <Muted>{sent ? `We sent a code to ${f.email.trim()}.` : 'Kally is invite-only for now. Enter the invite code you were given.'}</Muted>
    <Text style={{ height: 16 }} />
    {!sent ? <>
      <Input placeholder="Invite code" value={f.invite_code} onChangeText={set('invite_code')} autoCapitalize="characters" />
      <Input placeholder="Email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoComplete="email" />
      <Input placeholder="Username" value={f.username} onChangeText={set('username')} />
      <Input placeholder="Password" value={f.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password" />
      <ErrorText>{err}</ErrorText>
      <Button title="Continue" onPress={() => void start()} busy={busy} disabled={!f.email || !f.username || !f.password || !f.invite_code} />
    </> : <>
      <Input placeholder="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={8} />
      <ErrorText>{err}</ErrorText>
      <Button title="Verify and sign in" onPress={() => void verify()} busy={busy} disabled={code.trim().length < 6} />
    </>}
    <Text style={{ height: 14 }} />
    <Link href="/(auth)/login" style={{ color: colors.muted, textAlign: 'center' }}>Back to sign in</Link>
  </ScrollView></Screen>
}
