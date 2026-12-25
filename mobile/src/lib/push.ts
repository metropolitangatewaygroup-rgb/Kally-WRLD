// Registers this device's Expo push token with Kally. Needs a real device, notification permission, and an EAS project id.
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { post } from './api'

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) })

let current: string | null = null
export async function registerPush(): Promise<void> {
  try {
    if (!Device.isDevice || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return
    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId ?? (Constants as any).easConfig?.projectId
    if (!projectId) return // run `eas init` first
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Kally', importance: Notifications.AndroidImportance.DEFAULT })
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
    await post('/api/push/register', { token, platform: Platform.OS }); current = token
  } catch { /* push is optional; never block the app */ }
}
export async function unregisterPush(): Promise<void> { if (current) { try { await post('/api/push/unregister', { token: current }) } catch { /* signed out already */ } current = null } }
