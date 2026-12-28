# Kally Wrld V1

Next.js 16 (App Router) frontend + Route Handler backend on Vercel. Kally owns account credentials, email verification, and revocable sessions. App data is Postgres (Neon). Files are Cloudflare R2 (direct signed uploads). Payments are Paystack (server-side initialize/verify + signed webhook).

The real API in `lib/server/**` is used by default, mounted at `app/api/[[...path]]/route.ts`. Set `NEXT_PUBLIC_USE_MOCKS=true` only to opt into the browser-only demo.

## Deploy checklist
1. Create a Neon database. Set the env vars in `.env.example` on Vercel. `NEXT_PUBLIC_USE_MOCKS=false`.
2. `DATABASE_URL=... pnpm migrate` (checksum-tracked; never edit an applied migration, add the next numbered migration). This creates one workspace per existing onboarded artist/label and enables the verified signup → workspace → account-type flow.
3. Email: configure the connected Resend integration with `RESEND_API_KEY` and `RESEND_EMAIL_DOMAIN`; also set a random `SESSION_SECRET` of at least 32 characters.
4. R2: create the bucket and an API token (Object Read & Write). Add a CORS rule: origin `https://kally.world`, methods `PUT, GET, HEAD`, headers `Content-Type`, expose `ETag`.
5. Paystack: webhook URL `https://kally.world/api/billing/webhook`.
6. Sign in once with an email in `KALLY_ADMIN_EMAILS` to become admin. Then in Admin: set the **USD→NGN rate** (payouts return 503 until one exists), review plans (the membership entitlements, `release_credits: 3`, are a placeholder), stores, and settings.
7. `GET /api/health` lists anything still missing.

## Tests
`pnpm typecheck` · `pnpm test` (needs a local Postgres on `localhost:54329`, user `postgres`, trust auth; creates DB `kally_it`). The suite drives the real handlers against real Postgres with Resend, Paystack and R2 mocked at `fetch`, and parses every response with the frontend's zod schemas.

## Money rules
Integers only (NGN kobo; royalties USD cents; FX is kobo per USD). The ledger is append-only (DB triggers); corrections are new rows. Payout request writes a `payout_hold` row under an advisory lock; reject writes `payout_reversal`. Statement rows only credit holders whose split is accepted; others come back unmatched.

See `docs/API_CONTRACT.md` for the endpoint list.
