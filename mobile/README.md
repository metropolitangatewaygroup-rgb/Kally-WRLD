# Kally mobile (Expo)

Companion app for kally.world: sign in, release status, KC wallet (buy KC, membership via Paystack), royalties balance, Kally assistant (members), notifications.
It talks to the same API as the website. Creating and uploading releases stays on the web for now.

    npm install --legacy-peer-deps
    npx expo start            # scan with Expo Go, or press a/i for a simulator
    npx tsc --noEmit

API host: `app.json` > `expo.extra.apiUrl` (default https://kally.world).
Build: `eas build --platform all --profile production` (needs your Expo account; set the same bundle id `world.kally.app`).

Notes
- The session cookie (`kw_session`) is kept in the device keychain (expo-secure-store) and sent as a Cookie header.
- No payments happen in the app. KC and membership are bought on kally.world; the app only shows balance, membership and history.
  On iOS the wallet screen shows plain text and no link or price; on Android it has an "Open kally.world" button.
- Store policy risk: Apple (guideline 3.1.1 / 3.1.3) and Google Play both restrict steering users to outside payments for digital goods, and the rules differ by country and change. Check the current text for the storefronts you ship to before each submission, and be ready for a reviewer to ask for in-app purchase.


## In-app purchases (RevenueCat)
- Products: create the same product ids in App Store Connect, Play Console and RevenueCat; KC packs as consumables, membership as subscriptions. Register them via PUT /api/admin/iap/products, then set setting `iap_enabled` to true.
- Put the RevenueCat PUBLIC SDK keys in app.json extra.revenueCatIosKey / revenueCatAndroidKey.
- RevenueCat webhook -> POST https://kally.world/api/iap/webhook with Authorization header = env REVENUECAT_WEBHOOK_SECRET (confirm header setting in the RevenueCat dashboard).
- Needs a dev build (EAS), not Expo Go. Sandbox purchases are ignored in production unless IAP_ALLOW_SANDBOX=1.
- Store refunds are NOT auto-clawed back: they appear in /api/admin/iap/products `review` for a human decision.
## Builds
eas.json has development/preview/production profiles. Run `eas init` once (links the Expo project), then `eas build`. bitrise.yml runs typecheck and optionally triggers EAS (needs EXPO_TOKEN secret).

## Screens (non-staff)
Releases (create, edit, artwork + audio upload, splits, stores, rights, pay-with-KC submit), royalties (balance, payouts, convert to KC), bank accounts, contracts (PDF), referrals, support, profile & security, password reset, notifications, wallet, assistant. Staff/admin screens are intentionally not in the app.
## Push notifications
Server: set EXPO_PUSH_ENABLED=1 (optional EXPO_ACCESS_TOKEN if enhanced push security is on in Expo). App: needs `eas init` (adds extra.eas.projectId) and a physical device build. iOS also needs APNs credentials (EAS manages them).
