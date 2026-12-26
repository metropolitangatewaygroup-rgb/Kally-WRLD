import { Redirect, Tabs, router } from 'expo-router'
import { Image, Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSession } from '../../lib/session'
import { colors } from '../../components/ui'

const icon = (on: keyof typeof Ionicons.glyphMap, off: keyof typeof Ionicons.glyphMap) => ({ color, focused, size }: { color: any; focused: boolean; size: number }) => <Ionicons name={focused ? on : off} size={size} color={color} />
const Brand = ({ title }: { title: string }) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Image source={require('../../../assets/kw-mark.png')} style={{ width: 22, height: 21 }} resizeMode="contain" /><Text style={{ color: colors.text, fontWeight: '800', letterSpacing: 2, fontSize: 14 }}>{title.toUpperCase()}</Text></View>

export default function TabsLayout() {
  const { user } = useSession()
  if (!user) return <Redirect href="/(auth)/login" />
  const o = { headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false, headerTintColor: colors.text, sceneStyle: { backgroundColor: colors.bg }, headerTitle: ({ children }: { children: string }) => <Brand title={children} /> }
  return <Tabs screenOptions={{ ...o, tabBarStyle: { backgroundColor: colors.bg, borderTopColor: colors.line, height: 64, paddingTop: 6 }, tabBarActiveTintColor: colors.red, tabBarInactiveTintColor: colors.muted, tabBarLabelStyle: { fontSize: 11, fontWeight: '600' } }}>
    <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home', 'home-outline'), headerRight: () => <Pressable onPress={() => router.push('/(tabs)/more')} hitSlop={12} style={{ marginRight: 16 }} accessibilityLabel="Notifications"><Ionicons name="notifications-outline" size={23} color={colors.text} /></Pressable> }} />
    <Tabs.Screen name="releases" options={{ title: 'Releases', tabBarIcon: icon('disc', 'disc-outline') }} />
    <Tabs.Screen name="wallet" options={{ title: 'Wallet', tabBarIcon: icon('wallet', 'wallet-outline') }} />
    <Tabs.Screen name="assistant" options={{ title: 'Assistant', tabBarIcon: icon('sparkles', 'sparkles-outline') }} />
    <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('grid', 'grid-outline') }} />
  </Tabs>
}
