import { z } from 'zod'

export const roleSchema = z.enum(['artist', 'label', 'staff', 'admin'])
export const releaseStatusSchema = z.enum(['draft', 'in_review', 'needs_changes', 'approved', 'distributing', 'live', 'rejected', 'takedown_requested', 'taken_down'])
export const workspaceSchema = z.object({ id: z.string().uuid(), name: z.string(), account_type: z.enum(['artist', 'label']).nullable() })
export const userSchema = z.object({
  id: z.string().uuid(), username: z.string(), email: z.string().email(),
  display_name: z.string().nullable().optional(), bio: z.string().nullable().optional(), links: z.array(z.string()).optional(), role: roleSchema, status: z.enum(['active', 'suspended']),
  onboarded: z.boolean(), plan: z.string().nullable(), credits: z.number().int().nonnegative(), workspace: workspaceSchema.nullable().optional(),
  kc_balance: z.number().int().nonnegative().optional(), membership: z.object({ period: z.enum(['monthly', 'annual']), expires_at: z.string() }).nullable().optional(),
})
export const planSchema = z.object({ id: z.string(), name: z.string(), price_kobo: z.number().int().nonnegative(), entitlements: z.record(z.string(), z.unknown()), popular: z.boolean(), active: z.boolean() })
export const storeSchema = z.object({ id: z.string(), name: z.string(), active: z.boolean() })
export const artistDspProfileSchema = z.object({ id: z.string().uuid(), artist_id: z.string().uuid(), provider: z.enum(['spotify', 'apple_music', 'youtube_music', 'deezer', 'tidal', 'amazon_music', 'boomplay', 'audiomack', 'shazam']), profile_url: z.string().url(), profile_name: z.string().min(1).max(160), created_by: z.string().uuid(), created_at: z.string(), updated_at: z.string() })
export const splitSchema = z.object({ id: z.string(), holder_user_id: z.string().nullable(), invitee_email: z.string().nullable(), bps: z.number().int().min(0).max(10000), status: z.enum(['pending', 'accepted']) })
export const trackSchema = z.object({ id: z.string(), release_id: z.string(), position: z.number().int(), title: z.string(), isrc: z.string().nullable(), audio_name: z.string().nullable(), audio_size: z.number().nullable(), splits: z.array(splitSchema), explicit: z.boolean(), lyrics: z.string().nullable().optional(), contributors: z.array(z.object({ name: z.string(), role: z.string() })).optional(), songwriters: z.array(z.object({ name: z.string().min(1).max(160) })).optional(), instrumental: z.boolean().optional(), preview_start: z.number().int().nonnegative().optional() })
export const musicSearchSchema = z.object({ items: z.array(z.object({ id: z.string(), title: z.string(), release_id: z.string(), release_title: z.string(), release_type: z.enum(['single', 'ep', 'album']), position: z.number().int(), audio_name: z.string() })) })
export const timelineEventSchema = z.object({ id: z.string(), actor: z.string(), kind: z.string(), note: z.string(), created_at: z.string() })
export const releaseSchema = z.object({
  id: z.string(), owner_id: z.string(), type: z.enum(['single', 'ep', 'album']), title: z.string(), status: releaseStatusSchema,
  plan_id: z.string().nullable(), payment_id: z.string().nullable(), created_at: z.string(), submitted_at: z.string().nullable(),
  release_date: z.string().nullable(), original_release_date: z.string().nullable(), primary_artists: z.array(z.string()), featured_artists: z.array(z.string()), version: z.string().nullable(), genre: z.string().nullable(), subgenre: z.string().nullable(), language: z.string().nullable(), label_name: z.string().nullable(), p_line: z.string().nullable(), c_line: z.string().nullable(), explicit: z.boolean(), territories: z.array(z.string()), artwork_name: z.string().nullable(), artwork_valid: z.boolean().optional(), rights_accepted: z.boolean().optional(), upc: z.string().nullable(),
  tracks: z.array(trackSchema), stores: z.array(z.object({ id: z.string(), name: z.string(), status: z.enum(['pending', 'delivered', 'live', 'failed']), url: z.string().nullable(), reason: z.string().nullable() })),
  events: z.array(timelineEventSchema), staff_note: z.string().nullable(),
  once_delivery: z.object({ state: z.enum(['queued', 'processing', 'submitted', 'failed', 'unknown']), error_code: z.string().nullable(), updated_at: z.string() }).nullable().optional(),
})
export const ledgerSchema = z.object({ id: z.string(), user_id: z.string(), release_id: z.string().nullable(), kind: z.string(), amount_cents: z.number().int(), store: z.string().nullable(), territory: z.string().nullable(), period: z.string().nullable(), memo: z.string(), created_at: z.string() })
export const payoutSchema = z.object({ id: z.string(), user_id: z.string(), amount_cents: z.number().int().positive(), amount_kobo: z.number().int().positive(), bank_name: z.string(), account_last4: z.string(), status: z.enum(['pending', 'approved', 'paid', 'rejected']), reference: z.string().nullable(), note: z.string().nullable(), created_at: z.string() })
export const notificationSchema = z.object({ id: z.string(), user_id: z.string(), title: z.string(), body: z.string(), resource_id: z.string().nullable().optional(), read_at: z.string().nullable(), created_at: z.string() })
export const bankAccountSchema = z.object({ id: z.string(), user_id: z.string(), bank_code: z.string(), bank_name: z.string(), account_number: z.string(), account_name: z.string(), verified: z.boolean() })
export const ticketSchema = z.object({ id: z.string(), user_id: z.string().nullable(), subject: z.string(), status: z.enum(['open', 'pending', 'closed']), messages: z.array(z.object({ id: z.string(), author: z.string(), body: z.string(), created_at: z.string() })) })
export const apiErrorSchema = z.object({ error: z.object({ code: z.string(), message: z.string(), fields: z.record(z.string(), z.string()).optional() }) })
export const okSchema = z.object({ ok: z.boolean().optional(), message: z.string().optional() })
export const meSchema = z.object({ user: userSchema.nullable() })
export const listSchema = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item) })

export type User = z.infer<typeof userSchema>
export type Plan = z.infer<typeof planSchema>
export type Store = z.infer<typeof storeSchema>
export type Release = z.infer<typeof releaseSchema>
export type LedgerEntry = z.infer<typeof ledgerSchema>
export type Payout = z.infer<typeof payoutSchema>
export type Notification = z.infer<typeof notificationSchema>
export type BankAccount = z.infer<typeof bankAccountSchema>
export type Ticket = z.infer<typeof ticketSchema>
export type ReleaseType = z.infer<typeof releaseStatusSchema>

export const requestSchemas = {
  signup: z.object({ email: z.string().email(), username: z.string().min(3).max(20), password: z.string().min(12).max(128), referral_code: z.string().max(14).optional() }),
  login: z.object({ identifier: z.string().min(1), password: z.string().min(1).max(128) }),
  emailCode: z.object({ email: z.string().email(), code: z.string().length(6) }),
  resetStart: z.object({ email: z.string().email() }),
  resetComplete: z.object({ email: z.string().email(), code: z.string().length(6), password: z.string().min(12).max(128) }),
  createRelease: z.object({ type: z.enum(['single', 'ep', 'album']), title: z.string().min(1), plan_id: z.string().nullable().optional() }),
  payout: z.object({ amount_cents: z.number().int().positive(), bank_account_id: z.string() }),
  payment: z.object({ releaseId: z.string().optional(), planId: z.string().optional(), discountCode: z.string().max(12).optional() }),
  split: z.object({ invitee: z.string(), bps: z.number().int().min(0).max(10000) }),
  trackUpdate: z.object({ title: z.string().min(1).max(200).optional(), isrc: z.string().nullable().optional(), explicit: z.boolean().optional(), lyrics: z.string().max(100000).nullable().optional(), contributors: z.array(z.object({ name: z.string().min(1), role: z.string().min(1) })).optional(), songwriters: z.array(z.object({ name: z.string().trim().min(1).max(160) })).max(20).optional(), instrumental: z.boolean().optional(), preview_start: z.number().int().nonnegative().optional(), position: z.number().int().positive().optional() }),
}

export const responseSchemas = {
  plans: listSchema(planSchema), stores: listSchema(storeSchema), releases: listSchema(releaseSchema),
  ledger: listSchema(ledgerSchema), payouts: listSchema(payoutSchema), notifications: listSchema(notificationSchema),
  banks: z.object({ items: z.array(z.object({ code: z.string(), name: z.string() })) }),
  bankAccounts: listSchema(bankAccountSchema), tickets: listSchema(ticketSchema),
  overview: z.object({ live: z.number().int(), in_review: z.number().int(), drafts: z.number().int(), balance_cents: z.number().int(), recent_cents: z.number().int(), needs_attention: z.number().int() }),
  settings: z.object({ lead_time_days: z.number(), max_audio_mb: z.number(), min_payout_cents: z.number(), beta_invite_limit: z.number(), maintenance: z.boolean(), fx_rate: z.number(), fx_effective_at: z.string() }),
  royaltySummary: z.object({ balance_cents: z.number().int(), ngn_kobo: z.number().int(), fx_rate: z.number().int(), fx_effective_at: z.string(), monthly: z.array(ledgerSchema) }),
  billing: z.object({ plan: z.string().nullable(), credits: z.number().int(), entitlements: z.record(z.string(), z.unknown()) }),
  invoices: listSchema(z.object({ id: z.string(), reference: z.string(), amount_kobo: z.number().int(), status: z.string(), created_at: z.string() })),
  paymentDetail: z.object({ payment: z.object({ id: z.string(), reference: z.string(), user_id: z.string(), release_id: z.string().nullable(), plan_id: z.string().nullable(), amount_kobo: z.number().int(), status: z.enum(['pending', 'success', 'failed']) }), plan: planSchema.nullable() }),
}
