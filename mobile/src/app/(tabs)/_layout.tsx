import { Redirect, Tabs } from 'expo-router'
import { useSession } from '../../lib/session'
import { colors } from '../../components/ui'

export default function TabsLayout() {
  const { user } = useSession()
  if (!user) return <Redirect href="/(auth)/login" />
  const o = { headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.text, sceneStyle: { backgroundColor: colors.bg } }
  return <Tabs screenOptions={{ ...o, tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line }, tabBarActiveTintColor: colors.red, tabBarInactiveTintColor: colors.muted }}>
    <Tabs.Screen name="index" options={{ title: 'Home' }} />
    <Tabs.Screen name="releases" options={{ title: 'Releases' }} />
    <Tabs.Screen name="wallet" options={{ title: 'Wallet' }} />
    <Tabs.Screen name="assistant" options={{ title: 'Assistant' }} />
    <Tabs.Screen name="more" options={{ title: 'More' }} />
  </Tabs>
}
