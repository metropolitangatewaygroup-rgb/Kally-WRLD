import { Redirect, Stack, useSegments } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SessionProvider, useSession } from '../lib/session'
import { colors } from '../components/ui'

function Shell() {
  const { user, loading } = useSession(), seg = useSegments()
  const inAuth = seg[0] === '(auth)'
  if (!loading && !user && !inAuth && seg.length > 0) return <Redirect href="/(auth)/login" />
  const head = { headerShown: true, headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.text, headerShadowVisible: false }
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
    <Stack.Screen name="release/new" options={{ ...head, title: 'New release' }} />
    <Stack.Screen name="release/[id]" options={{ ...head, title: 'Release' }} />
    <Stack.Screen name="royalties" options={{ ...head, title: 'Royalties' }} />
    <Stack.Screen name="bank" options={{ ...head, title: 'Bank accounts' }} />
    <Stack.Screen name="profile" options={{ ...head, title: 'Profile & security' }} />
    <Stack.Screen name="support" options={{ ...head, title: 'Support' }} />
    <Stack.Screen name="referrals" options={{ ...head, title: 'Referrals' }} />
    <Stack.Screen name="contracts" options={{ ...head, title: 'Contracts' }} />
  </Stack>
}
export default function Root() { return <SessionProvider><StatusBar style="light" /><Shell /></SessionProvider> }
