// Store purchases via RevenueCat. The app never credits anything itself: the Kally server credits KC from the verified
// RevenueCat webhook (app_user_id = Kally user id). After a purchase we poll the wallet until the server shows it.
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import Purchases, { type PurchasesStoreProduct } from 'react-native-purchases'
import { get } from './api'

const keys = (Constants.expoConfig?.extra ?? {}) as { revenueCatIosKey?: string; revenueCatAndroidKey?: string }
const apiKey = Platform.OS === 'ios' ? keys.revenueCatIosKey : Platform.OS === 'android' ? keys.revenueCatAndroidKey : undefined
let configured = false

export type CatalogItem = { product_id: string; kind: 'kc_pack' | 'membership'; kc_qty: number | null; period: 'monthly' | 'annual' | null }
export type Offer = CatalogItem & { store: PurchasesStoreProduct }

export const iapAvailable = () => !!apiKey && (Platform.OS === 'ios' || Platform.OS === 'android')

export async function iapLogin(userId: string) {
  if (!iapAvailable()) return
  if (!configured) { Purchases.configure({ apiKey: apiKey! }); configured = true }
  await Purchases.logIn(userId)
}
export async function iapLogout() { if (configured) { try { await Purchases.logOut() } catch { /* anonymous already */ } } }

// Server decides which products are sold; the store decides the price shown (local currency, store tax rules).
export async function loadOffers(): Promise<{ enabled: boolean; offers: Offer[] }> {
  const cat = await get<{ enabled: boolean; items: CatalogItem[] }>('/api/iap/products')
  if (!cat.enabled || !iapAvailable() || cat.items.length === 0) return { enabled: false, offers: [] }
  const [packs, subs] = await Promise.all([
    Purchases.getProducts(cat.items.filter((i) => i.kind === 'kc_pack').map((i) => i.product_id), Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION),
    Purchases.getProducts(cat.items.filter((i) => i.kind === 'membership').map((i) => i.product_id), Purchases.PRODUCT_CATEGORY.SUBSCRIPTION),
  ])
  const byId = new Map([...packs, ...subs].map((p) => [p.identifier, p]))
  return { enabled: true, offers: cat.items.flatMap((i) => (byId.has(i.product_id) ? [{ ...i, store: byId.get(i.product_id)! }] : [])) }
}

export type BuyResult = 'credited' | 'pending' | 'cancelled'
export async function buy(o: Offer, before: { balance: number; hasMembership: boolean }): Promise<BuyResult> {
  try { await Purchases.purchaseStoreProduct(o.store) }
  catch (e: any) { if (e?.userCancelled) return 'cancelled'; throw e }
  // Webhook delivery is asynchronous. Poll briefly; if it hasn't landed we say so honestly instead of claiming success.
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    const w = await get<any>('/api/kc/wallet')
    if (w.balance > before.balance || (!!w.membership && !before.hasMembership)) return 'credited'
  }
  return 'pending'
}
export const restore = () => Purchases.restorePurchases()
