import { useState } from 'react'
import { ScrollView } from 'react-native'
import { router } from 'expo-router'
import { post } from '../../lib/api'
import { AuthHero, Button, ErrorText, H1, Input, Muted, Screen } from '../../components/ui'

export default function Forgot() {
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [pw, setPw] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(false) } }
  return <Screen><ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled"><AuthHero /><H1>Reset password</H1>
    <Muted>{sent ? 'Enter the code we emailed you and choose a new password.' : 'We will email you a reset code.'}</Muted>
    <Input placeholder="Email" value={email} onChangeText={setEmail} keyboardType="email-address" editable={!sent} />
    {sent ? <><Input placeholder="Code" value={code} onChangeText={setCode} keyboardType="number-pad" /><Input placeholder="New password" value={pw} onChangeText={setPw} secureTextEntry /></> : null}
    <ErrorText>{err}</ErrorText>
    {sent ? <Button title="Set new password" busy={busy} disabled={!code || !pw} onPress={() => void run(async () => { await post('/api/auth/password-reset/complete', { email: email.trim(), code: code.trim(), password: pw }); router.replace('/(auth)/login') })} />
      : <Button title="Send code" busy={busy} disabled={!email.trim()} onPress={() => void run(async () => { await post('/api/auth/password-reset/start', { email: email.trim() }); setSent(true) })} />}
    <Button title="Back to sign in" kind="ghost" onPress={() => router.replace('/(auth)/login')} /></ScrollView></Screen>
}
