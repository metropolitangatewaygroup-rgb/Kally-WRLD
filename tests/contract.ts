// Every successful response is parsed with the same zod schemas the frontend uses (lib/api/schemas.ts and the inline ones in components).
import { z } from 'zod'
import { releaseSchema, trackSchema, userSchema, ticketSchema, bankAccountSchema, payoutSchema, responseSchemas, listSchema, ledgerSchema, planSchema, storeSchema, notificationSchema, meSchema } from '@/lib/api/schemas'

const rel = z.object({ release: releaseSchema })
const roster = z.object({ id: z.string(), label_id: z.string(), artist_id: z.string(), status: z.enum(['pending', 'accepted']) })
const dspProfile = z.object({ id: z.string().uuid(), artist_id: z.string().uuid(), provider: z.enum(['spotify', 'apple_music', 'youtube_music', 'deezer', 'tidal', 'amazon_music', 'boomplay', 'audiomack', 'shazam']), profile_url: z.string().url(), profile_name: z.string().min(1).max(160), created_by: z.string().uuid(), created_at: z.string(), updated_at: z.string() })
const stmt = z.object({ id: z.string(), filename: z.string(), source: z.string().optional(), environment: z.enum(['production', 'sandbox']).optional(), rows: z.number(), matched: z.number(), created_at: z.string(), reversed: z.boolean().optional() })
const rules: [string, RegExp, z.ZodTypeAny][] = [
  ['GET', /^\/api\/me$/, meSchema], ['GET', /^\/api\/plans$/, responseSchemas.plans], ['GET', /^\/api\/stores$/, responseSchemas.stores],
  ['GET', /^\/api\/releases$/, responseSchemas.releases], ['GET', /^\/api\/releases\/[^/]+$/, rel], ['POST', /^\/api\/releases$/, rel], ['PATCH', /^\/api\/releases\/[^/]+$/, rel],
  ['POST', /^\/api\/releases\/[^/]+\/tracks$/, z.object({ track: trackSchema })], ['POST', /^\/api\/billing\/use-credit$/, rel],
  ['GET', /^\/api\/releases\/[^/]+\/media$/, z.object({ artwork_url: z.string().nullable(), tracks: z.record(z.string(), z.string()) })],
  ['POST', /^\/api\/uploads\/presign$/, z.object({ url: z.string().url(), fileId: z.string() })], ['POST', /^\/api\/uploads\/[^/]+\/complete$/, z.object({ file: z.unknown() })],
  ['GET', /^\/api\/overview$/, responseSchemas.overview], ['GET', /^\/api\/settings$/, responseSchemas.settings], ['GET', /^\/api\/billing$/, responseSchemas.billing], ['GET', /^\/api\/invoices$/, responseSchemas.invoices],
  ['GET', /^\/api\/royalties\/summary$/, responseSchemas.royaltySummary], ['GET', /^\/api\/royalties\/ledger$/, responseSchemas.ledger], ['GET', /^\/api\/payouts$/, responseSchemas.payouts], ['GET', /^\/api\/admin\/payouts$/, responseSchemas.payouts],
  ['POST', /^\/api\/payouts$/, z.object({ payout: payoutSchema })], ['POST', /^\/api\/admin\/payouts\/[^/]+\/(approve|paid|reject)$/, z.object({ payout: payoutSchema })],
  ['GET', /^\/api\/notifications$/, responseSchemas.notifications], ['GET', /^\/api\/bank-accounts$/, responseSchemas.bankAccounts], ['POST', /^\/api\/bank-accounts$/, z.object({ bank_account: bankAccountSchema })],
  ['GET', /^\/api\/banks$/, responseSchemas.banks], ['POST', /^\/api\/bank-accounts\/resolve$/, z.object({ account_name: z.string(), demo: z.boolean() })],
  ['GET', /^\/api\/support\/tickets$/, responseSchemas.tickets], ['POST', /^\/api\/support\/(tickets|contact)$/, z.object({ ticket: ticketSchema })], ['POST', /^\/api\/support\/tickets\/[^/]+\/messages$/, z.object({ ticket: ticketSchema })],
  ['GET', /^\/api\/marketing\/preferences$/, z.object({ subscribed: z.boolean(), consented_at: z.string().nullable(), unsubscribed_at: z.string().nullable() })], ['PUT', /^\/api\/marketing\/preferences$/, z.object({ subscribed: z.boolean(), consented_at: z.string().nullable(), unsubscribed_at: z.string().nullable() })], ['POST', /^\/api\/marketing\/unsubscribe$/, z.object({ ok: z.boolean() })],
  ['GET', /^\/api\/contracts$/, z.object({ items: z.array(z.object({ id: z.string(), owner_id: z.string(), uploaded_by: z.string(), filename: z.string(), size: z.number(), status: z.string(), created_at: z.string(), download_url: z.string().nullable() })) })], ['POST', /^\/api\/contracts\/presign$/, z.object({ id: z.string(), url: z.string().url() })], ['POST', /^\/api\/contracts\/[^/]+\/complete$/, z.object({ document: z.unknown() })], ['DELETE', /^\/api\/contracts\/[^/]+$/, z.object({ ok: z.boolean() })],
  ['GET', /^\/api\/admin\/users$/, listSchema(userSchema)], ['GET', /^\/api\/admin\/users\/[^/]+$/, z.object({ user: userSchema, releases: z.array(releaseSchema), ledger: z.array(ledgerSchema) })], ['PATCH', /^\/api\/admin\/users\/[^/]+$/, z.object({ user: userSchema })],
  ['GET', /^\/api\/admin\/overview$/, z.object({ users: z.number(), releases: z.number(), in_review: z.number(), pending_payouts: z.number(), ledger_cents: z.number(), failures: z.number() })],
  ['GET', /^\/api\/admin\/beta-invites$/, z.object({ issued: z.number(), redeemed: z.number(), available: z.number(), limit: z.number() })],
  ['POST', /^\/api\/admin\/beta-invites$/, z.object({ codes: z.array(z.string()), message: z.string() })],
  ['GET', /^\/api\/admin\/audit$/, z.object({ items: z.array(z.object({ id: z.string(), actor: z.string(), action: z.string(), target: z.string(), created_at: z.string() })) })],
  ['GET', /^\/api\/admin\/marketing\/campaigns$/, z.object({ items: z.array(z.object({ id: z.string(), subject: z.string(), status: z.string(), recipient_count: z.number(), sent_count: z.number(), failed_count: z.number(), created_at: z.string(), sent_at: z.string().nullable() })) })], ['POST', /^\/api\/admin\/marketing\/campaigns$/, z.object({ campaign: z.object({ id: z.string(), subject: z.string(), status: z.string(), recipient_count: z.number(), sent_count: z.number(), failed_count: z.number(), created_at: z.string(), sent_at: z.string().nullable() }) })], ['POST', /^\/api\/admin\/marketing\/campaigns\/[^/]+\/send$/, z.object({ campaign: z.object({ id: z.string(), subject: z.string(), status: z.string(), recipient_count: z.number(), sent_count: z.number(), failed_count: z.number(), created_at: z.string(), sent_at: z.string().nullable() }) })],
  ['POST', /^\/api\/admin\/integrations\/once\/royalties$/, z.object({ environment: z.enum(['production', 'sandbox']), period: z.string(), count: z.number(), rows: z.array(z.object({ isrc: z.string(), store: z.string(), territory: z.string(), period: z.string(), units: z.number(), amount_cents: z.number() })) })],
  ['GET', /^\/api\/admin\/statements$/, z.object({ items: z.array(stmt) })], ['POST', /^\/api\/admin\/statements\/(commit|[^/]+\/reverse)$/, z.object({ statement: stmt })],
  ['POST', /^\/api\/admin\/statements\/dry-run$/, z.object({ filename: z.string(), rows: z.number(), matched: z.number(), unmatched: z.array(z.object({ row: z.number(), isrc: z.string(), error: z.string() })), matched_rows: z.array(z.object({ isrc: z.string(), store: z.string(), territory: z.string(), period: z.string(), units: z.number(), amount_cents: z.number() })) })],
  ['GET', /^\/api\/admin\/plans$/, z.object({ items: z.array(planSchema) })], ['PUT', /^\/api\/admin\/plans$/, z.object({ items: z.array(planSchema) })], ['GET', /^\/api\/admin\/stores$/, z.object({ items: z.array(storeSchema) })], ['PUT', /^\/api\/admin\/stores$/, z.object({ items: z.array(storeSchema) })],
  ['GET', /^\/api\/roster$/, z.object({ items: z.array(roster) })], ['POST', /^\/api\/roster$/, z.object({ roster })],
  ['GET', /^\/api\/artist-dsp-profiles$/, z.object({ items: z.array(dspProfile) })], ['PUT', /^\/api\/artist-dsp-profiles$/, z.object({ profile: dspProfile })], ['DELETE', /^\/api\/artist-dsp-profiles\/[^/]+$/, z.object({ ok: z.boolean() })],
  ['GET', /^\/api\/staff\/queue$/, responseSchemas.releases],
  ['POST', /^\/api\/staff\/releases\/[^/]+\/(claim|approve|request-changes|reject|takedown\/process|stores\/[^/]+\/(delivered|live|failed))$/, rel], ['PATCH', /^\/api\/staff\/releases\/[^/]+$/, rel],
  ['POST', /^\/api\/auth\/(signup|verification\/resend|password-reset\/start)$/, z.object({ message: z.string(), demo_code: z.string().optional() })], ['POST', /^\/api\/auth\/(verify-email|login|password-reset\/complete)$/, z.object({ user: userSchema, onboarded: z.boolean() })], ['POST', /^\/api\/auth\/(password\/change|logout|logout-all)$/, z.object({ ok: z.boolean().optional(), message: z.string().optional() })],
  ['POST', /^\/api\/checkout$/, z.object({ authorizationUrl: z.string(), reference: z.string(), amount_kobo: z.number().int(), original_amount_kobo: z.number().int().optional(), discount_kobo: z.number().int().optional() })],
  ['GET', /^\/api\/referrals\/me$/, z.object({ code: z.string(), link: z.string().url(), created_at: z.string(), stats: z.object({ signups: z.number(), verified: z.number(), converted: z.number() }) })],
  ['GET', /^\/api\/admin\/discount-codes$/, z.object({ items: z.array(z.object({ id: z.string(), code: z.string(), percent_off: z.number(), created_at: z.string(), redeemed_at: z.string().nullable(), disabled_at: z.string().nullable(), status: z.string(), created_by: z.string() })) })],
  ['POST', /^\/api\/admin\/discount-codes$/, z.object({ discount: z.object({ id: z.string(), code: z.string(), percent_off: z.number(), created_at: z.string(), redeemed_at: z.string().nullable(), disabled_at: z.string().nullable(), status: z.string() }) })],
  ['POST', /^\/api\/admin\/discount-codes\/[^/]+\/disable$/, z.object({ ok: z.boolean() })],
  ['GET', /^\/api\/billing\/verify$/, z.object({ status: z.enum(['pending', 'success', 'failed']), amount_kobo: z.number(), reference: z.string(), release_id: z.string().nullable(), purpose: z.string() })],
  ['GET', /^\/api\/tracks\/[^/]+\/splits$/, z.object({ items: z.array(z.unknown()) })], ['PUT', /^\/api\/tracks\/[^/]+\/splits$/, z.object({ items: z.array(z.unknown()) })],
  ['GET', /^\/api\/profile$/, z.object({ user: userSchema })], ['PATCH', /^\/api\/profile$/, z.object({ user: userSchema })],
]
export const covered = new Set<string>()
export function check(method: string, path: string, status: number, data: unknown) {
  if (status < 200 || status >= 300) return
  const p = path.split('?')[0]
  for (const [m, re, schema] of rules) if (m === method && re.test(p)) {
    const r = schema.safeParse(data)
    if (!r.success) throw new Error(`CONTRACT ${method} ${p}: ${JSON.stringify(r.error.issues.slice(0, 3))}`)
    covered.add(`${m} ${re.source}`); return
  }
}

export const uncovered = () => rules.map(([m, re]) => `${m} ${re.source}`).filter((k) => !covered.has(k))
