# Kally Wrld API Contract

This document defines the JSON contract consumed by the V1 frontend. The frontend uses `lib/api/client.ts`; page components call that client rather than `fetch` directly. All request and response amounts are integers: `*_kobo` is NGN subunits and `*_cents` is USD subunits. Errors use `{ "error": { "code": string, "message": string, "fields"?: Record<string,string> } }`. Validation failures are 400, unauthenticated requests 401, forbidden actions 403, missing resources 404, and rate limits 429.

In mock mode, requests are handled in the browser and persisted under a versioned localStorage key with an in-memory fallback. The real transport sends same-origin JSON with `credentials: "same-origin"`; the session cookie remains HttpOnly. Every response is parsed with the Zod schema passed to `request()` in `lib/api/client.ts`.

## Authentication

| Method and path | Request | Response |
|---|---|---|
| GET `/api/username/check/:u` | none | `{ available: boolean }` |
| POST `/api/auth/signup` | `{ email, username, password, account_type: "artist" | "label" }` | `{ message }` (demo additionally returns `demo_code`) |
| POST `/api/auth/verify-email` | `{ email, code }` | `{ user, onboarded }` |
| POST `/api/auth/verification/resend` | `{ email }` | `{ message }` |
| POST `/api/auth/login` | `{ identifier, password }` | `{ user, onboarded }` |
| POST `/api/auth/password-reset/start` | `{ email }` | `{ message }` (same response regardless of account existence) |
| POST `/api/auth/password-reset/complete` | `{ email, code, password }` | `{ user, onboarded }` |
| POST `/api/auth/password/change` | `{ current_password, new_password }` (authenticated) | `{ ok: true }` |
| POST `/api/auth/logout` | `{}` | `{ ok: true }` |
| POST `/api/auth/logout-all` | `{}` | `{ ok: true }`; revokes all existing sessions |
| GET `/api/me` | none | `{ user: User | null }` |
| POST `/api/onboarding` | `{ account_type, display_name? }` | `{ user }` |
| GET `/api/health` | none | `{ ok, mode? }` |

`User` is `{ id, username, email, display_name?, role, status, onboarded, plan, credits }`. Password hashes and provider identities are never included in the user response. Roles are `artist`, `label`, `staff`, `admin`; status is `active` or `suspended`.

## Catalogue and upload

| Method and path | Request | Response |
|---|---|---|
| GET `/api/plans` | none | `{ items: Plan[] }` |
| GET `/api/stores` | none | `{ items: Store[] }` |
| GET `/api/releases` | none | `{ items: Release[] }` |
| POST `/api/releases` | `{ type, title, plan_id? }` | `{ release }` |
| GET `/api/releases/:id` | none | `{ release }` |
| PATCH `/api/releases/:id` | editable release fields, including `artwork_valid` and `rights_accepted` | `{ release }` |
| DELETE `/api/releases/:id` | none; draft owner only | `{ ok: true }` |
| POST `/api/releases/:id/submit` | `{}`; requires verified artwork, rights confirmation, valid track count/audio/splits/stores/date and successful payment | `{ release }` |
| POST `/api/releases/:id/takedown` | `{ reason? }` | `{ release }` |
| GET `/api/releases/:id/timeline` | none | `{ items: TimelineEvent[] }` |
| POST `/api/releases/:id/tracks` | `{ title?, filename, size, contentType? }` | `{ track }` |
| PATCH `/api/tracks/:id` | `{ title?, isrc?, explicit?, lyrics?, contributors?, instrumental?, preview_start?, position? }` | `{ track }` |
| DELETE `/api/tracks/:id` | draft owner only | `{ ok: true }` |
| POST `/api/uploads/presign` | `{ kind, filename, size, contentType }` | `{ url, fileId }` |
| POST `/api/uploads/:fileId/complete` | `{ size, contentType }` | `{ file }` |

A release contains `type`, `status`, `plan_id`, `payment_id`, metadata, tracks, selected stores, and timeline events. Track splits use basis points (`bps`) and total exactly 10,000. Valid audio is WAV/FLAC; cover art is JPG/PNG at exactly 3000×3000.

## Splits, billing, royalties, payouts

| Method and path | Request | Response |
|---|---|---|
| GET `/api/tracks/:id/splits` | none | `{ items: Split[] }` |
| PUT `/api/tracks/:id/splits` | `{ splits: [{ invitee, bps }] }` | `{ items: Split[] }` |
| POST `/api/splits/:id/accept` | none | `{ ok: true }` |
| POST `/api/checkout` | `{ releaseId? , planId? }` | `{ authorizationUrl, reference, amount_kobo }` |
| GET `/api/billing` | none | `{ plan, credits, entitlements }` |
| GET `/api/invoices` | none | `{ items: Invoice[] }` |
| GET `/api/billing/verify?reference=` | none | `{ status, amount_kobo, reference }` |
| POST `/api/billing/use-credit` | `{ releaseId }` | `{ release, credits }` |
| GET `/api/royalties/summary` | none | `{ balance_cents, ngn_kobo, fx_rate, fx_effective_at, monthly }` |
| GET `/api/royalties/ledger?cursor=&filters=` | none | `{ items: LedgerEntry[], nextCursor? }` |
| GET `/api/royalties/export` | none | `text/csv` with formula-injection escaping |
| GET `/api/payouts` | none | `{ items: Payout[] }` |
| POST `/api/payouts` | `{ amount_cents, bank_account_id }` | `{ payout }` |
| GET `/api/banks` | none | `{ items: [{ code, name }] }` |
| POST `/api/bank-accounts/resolve` | `{ bank_code, account_number }` | `{ account_name, demo? }` |
| GET `/api/bank-accounts` | none | `{ items: BankAccount[] }` |
| POST `/api/bank-accounts` | `{ bank_code, bank_name, account_number, account_name }` | `{ bank_account }` |
| DELETE `/api/bank-accounts/:id` | none | `{ ok: true }` |
| GET `/api/profile` | none | `{ user }` |
| PATCH `/api/profile` | `{ display_name?, bio?, links?: string[] }` | `{ user }` |
| GET `/api/notifications` | none | `{ items: Notification[] }` |
| POST `/api/notifications/read` | `{ id? }` | `{ ok: true }` |

## Support and labels

| Method and path | Request | Response |
|---|---|---|
| GET `/api/support/tickets` | none | `{ items: Ticket[] }` |
| POST `/api/support/tickets` | `{ subject, message }` | `{ ticket }` |
| POST `/api/support/tickets/:id/messages` | `{ body }` | `{ ticket }` |
| POST `/api/support/contact` | `{ subject, message }` | `{ ticket }` |
| GET `/api/roster` | none | `{ items: RosterEntry[] }` |
| POST `/api/roster` | `{ invitee }` | `{ roster }` |
| DELETE `/api/roster/:id` | none | `{ ok: true }` |

## Staff

| Method and path | Request | Response |
|---|---|---|
| GET `/api/staff/queue` | none | `{ items: Release[] }` (oldest first) |
| POST `/api/staff/releases/:id/claim` | `{}` | `{ release }` |
| PATCH `/api/staff/releases/:id` | `{ upc, isrcs: string[] }` | `{ release }` (identifier change is added to timeline) |
| POST `/api/staff/releases/:id/approve` | `{ upc, isrcs: string[] }` | `{ release }`; rejects unless UPC and every track ISRC are present |
| POST `/api/staff/releases/:id/request-changes` | `{ reason }` | `{ release }` |
| POST `/api/staff/releases/:id/reject` | `{ reason }` | `{ release }` |
| POST `/api/staff/releases/:id/stores/:storeId/delivered` | `{ url, delivered_at? }` | `{ release }` |
| POST `/api/staff/releases/:id/stores/:storeId/live` | `{}` | `{ release }` |
| POST `/api/staff/releases/:id/stores/:storeId/failed` | `{ reason }` | `{ release }` |
| POST `/api/staff/releases/:id/takedown/process` | `{ note? }` | `{ release }` |

## Admin

| Method and path | Request | Response |
|---|---|---|
| GET `/api/admin/overview` | none | `{ users, releases, in_review, pending_payouts, ledger_cents, failures }` |
| GET `/api/admin/users` | none | `{ items: User[] }` |
| GET `/api/admin/users/:id` | none | `{ user, releases: Release[], ledger: LedgerEntry[] }` |
| PATCH `/api/admin/users/:id` | `{ role? , status? }` | `{ user }` |
| GET `/api/admin/payouts` | none | `{ items: Payout[] }` |
| POST `/api/admin/payouts/:id/approve` | `{}` | `{ payout }` |
| POST `/api/admin/payouts/:id/reject` | `{ reason }` | `{ payout }` |
| POST `/api/admin/payouts/:id/paid` | `{ reference }` | `{ payout }` |
| POST `/api/admin/statements/dry-run` | `{ filename, rows, csvRows: [{ isrc, store, territory, period, units, amount_cents }] }` | `{ filename, rows, matched, unmatched: [{ row, isrc, error }], matched_rows }` |
| POST `/api/admin/statements/commit` | `{ filename, rows, amount_cents, store, territory, period }` | `{ statement }` |
| POST `/api/admin/statements/:id/reverse` | `{ reason }` | `{ statement }` |
| PUT `/api/admin/plans` | `{ id, price_kobo?, entitlements?, active? }` | `{ items: Plan[] }` |
| PUT `/api/admin/stores` | `{ id, active? }` | `{ items: Store[] }` |
| PUT `/api/admin/rates` | `{ rate }` | `{ fx: { rate, effective_at } }` |
| PUT `/api/admin/settings` | settings fields | `{ settings }` |
| GET `/api/admin/audit` | none | `{ items: AuditEntry[] }` |

The browser demo is an interface prototype, not a substitute for backend authorization, payment verification, durable storage, file scanning, or legal review. The production server must validate permissions and amounts independently of any browser-supplied value.

---
## Implemented backend: differences and additions (authoritative over the notes above)
- **Errors**: `{ "error": { code, message, fields? } }`; 401 `unauthenticated`, 403 `forbidden|suspended`, 409 `invalid_status|duplicate_*|already_*`, 503 `maintenance|no_rate|not_configured`.
- **Session**: HttpOnly `kw_session` (7 days) holds only the Kally user id. Role/status are re-read from the DB on every request. Unsafe methods reject a cross-origin `Origin`.
- **Uploads**: `POST /api/uploads/presign` → presigned R2 PUT + `fileId`; `POST /api/uploads/:fileId/complete` HEADs the object, checks size, magic bytes (WAV/FLAC) and, for artwork, that it is a real 3000×3000 JPG/PNG. Failed files are deleted.
- **File linkage**: `POST /api/releases/:id/tracks` requires `file_id`; `PATCH /api/releases/:id` takes `artwork_file_id`. The client's `artwork_valid`, `status`, `payment_id` are ignored.
- **Previews**: `GET /api/releases/:id/media` → `{ artwork_url, tracks: { [trackId]: url } }` (15 min signed GETs) for the owner, staff, and (read only) a label with an accepted roster link.
- **Payments**: `POST /api/checkout { releaseId | planId }` → price from the DB, Paystack `authorizationUrl`; callback `/app/payment/return?reference=`. `GET /api/billing/verify?reference=` and `POST /api/billing/webhook` (HMAC-SHA512) both call one idempotent `applyPayment` that checks amount and NGN. Release payment submits for review; a membership grants `release_credits` and extends expiry. `POST /api/billing/use-credit { releaseId }` spends one credit atomically (no per-release plan needed).
- **Statements**: dry-run and commit take `csvRows` and are re-validated server-side. A row is unmatched if the ISRC is unknown, the track splits are incomplete, or any split is still pending. Re-importing identical rows → 409 `duplicate_statement`. `POST /api/admin/statements/:id/reverse` writes negative twin rows once.
- **Payouts**: `POST /api/payouts` holds the amount; below `min_payout_cents` → 400; no FX rate → 503. Admin approve / paid (reference required) / reject (reason required; releases the hold once).
- **Roster**: `POST /api/roster { invitee }` (label → existing artist), notification `Roster invitation` (`resource_id` = roster id), `POST /api/roster/:id/accept` (artist), `DELETE /api/roster/:id` (either side).
- **Staff**: `POST /api/staff/releases/:id/{claim,approve,request-changes,reject,takedown/process}`, `PATCH /api/staff/releases/:id { upc, isrcs }` (GS1 check digit, ISRC format, uniqueness), store updates `POST|PATCH /api/staff/releases/:id/stores/:storeId/{delivered,live,failed}`. Approval requires a UPC and an ISRC on every track. A failed store does not change the release status.
- **Admin**: users PATCH cannot demote/suspend yourself or the last admin; `PUT /api/admin/rates` bounds 50,000–500,000 kobo/USD and needs `confirm: true` for a >25% jump; `PUT /api/admin/settings` is whitelisted and range-checked.
- **Support**: `POST /api/support/contact` works signed out but needs `email`. `ticket.user_id` may be null.
- **Cron**: `GET /api/cron/expire-plans` (daily, `Authorization: Bearer $CRON_SECRET`).
- **Not implemented**: `/api/mock/*` and `/api/demo/*` (mock mode only).
