import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { q, q1 } from '../db'
import { HttpError, bad, conflict, notFound, isObj, mustUuid, str } from '../http'
import { audit, limit } from '../util'
import type { Route } from '../router'
import { decryptIntegrationCredentials, fetchOnceRoyaltyRows, submitApprovedReleaseToOnce } from '../once-distribution'

const ADMINS = ['admin'] as 'admin'[]
type IntegrationInput = { providerKey: string; displayName: string; environment: 'sandbox' | 'production'; settings: Record<string, unknown>; credentials?: Record<string, string> }

function assertNonSecretSettings(value: unknown, depth = 0) {
  if (depth > 8) throw bad('Settings are nested too deeply.', { settings: 'invalid' })
  if (Array.isArray(value)) {
    for (const item of value) assertNonSecretSettings(item, depth + 1)
    return
  }
  if (isObj(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (/(secret|token|password|credential|api[_-]?key|private[_-]?key|access[_-]?key)/i.test(key)) throw bad('Secrets belong in Credentials JSON, not Settings JSON.', { settings: 'sensitive_field' })
      assertNonSecretSettings(item, depth + 1)
    }
  }
}

function readInput(body: Record<string, any>, partial = false): IntegrationInput {
  const providerKey = str(body.provider_key, 64).trim().toLowerCase()
  const displayName = str(body.display_name, 120).trim()
  const environment = body.environment ?? 'sandbox'
  if (!partial || body.provider_key !== undefined) {
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(providerKey)) throw bad('Use a provider key with 2–64 lowercase letters, numbers, hyphens, or underscores.', { provider_key: 'invalid' })
  }
  if (!partial || body.display_name !== undefined) {
    if (!displayName) throw bad('Display name is required.', { display_name: 'required' })
  }
  if (!['sandbox', 'production'].includes(environment)) throw bad('Choose sandbox or production.', { environment: 'invalid' })
  const settings = body.settings === undefined ? {} : body.settings
  if (!isObj(settings) || JSON.stringify(settings).length > 20_000) throw bad('Settings must be a JSON object smaller than 20 KB.', { settings: 'invalid' })
  assertNonSecretSettings(settings)
  let credentials: Record<string, string> | undefined
  if (body.credentials !== undefined) {
    if (!isObj(body.credentials)) throw bad('Credentials must be a JSON object.', { credentials: 'invalid' })
    const entries = Object.entries(body.credentials)
    if (entries.length > 50) throw bad('A maximum of 50 credential fields is allowed.', { credentials: 'too_many' })
    credentials = {}
    for (const [key, value] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key) || typeof value !== 'string' || value.length > 4096) {
        throw bad('Credential field names or values are invalid.', { credentials: 'invalid' })
      }
      if (value.length) credentials[key] = value
    }
    if (!Object.keys(credentials).length) credentials = undefined
  }
  if (providerKey === 'once_app' && credentials) {
    const token = credentials.api_key ?? credentials.token
    if (!token?.startsWith('once_pat_')) throw bad('ONCE requires a personal access token beginning with once_pat_.', { credentials: 'invalid_once_token' })
  }
  return { providerKey, displayName, environment, settings: settings as Record<string, unknown>, credentials }
}

function encryptCredentials(credentials: Record<string, string>) {
  const configuredKey = process.env.INTEGRATION_ENCRYPTION_KEY
  if (!configuredKey || configuredKey.length < 32) throw new HttpError(503, 'integration_encryption_unavailable', 'Credential encryption is not configured. Ask an administrator to configure the integration encryption key.')
  const key = createHash('sha256').update(configuredKey).digest()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()])
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64'), fields: Object.keys(credentials).sort() }
}

function safeView(row: Record<string, any>) {
  return {
    id: row.id,
    provider_key: row.provider_key,
    display_name: row.display_name,
    environment: row.environment,
    status: row.status,
    enabled: row.enabled,
    has_credentials: Boolean(row.has_credentials),
    credential_fields: Array.isArray(row.credential_fields) ? row.credential_fields : [],
    settings: row.settings ?? {},
    last_checked_at: row.last_checked_at,
    last_error_code: row.last_error_code,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

async function recordIntegrationAudit(actorId: string, integrationId: string, action: string, metadata: Record<string, unknown>, ip: string) {
  await q(`INSERT INTO integration_audit_log (actor_id, integration_id, action, target, metadata, ip) VALUES ($1,$2,$3,$4,$5,$6)`, [actorId, integrationId, action, integrationId, JSON.stringify(metadata), isIP(ip) ? ip : null])
}

const selectIntegration = `SELECT id, provider_key, display_name, environment, status, enabled, credentials_ciphertext IS NOT NULL AS has_credentials, credential_fields, settings, last_checked_at, last_error_code, created_at, updated_at FROM platform_integrations`

export const routes: Route[] = [
  ['GET', '/api/admin/integrations', ADMINS, async () => ({ items: (await q(`${selectIntegration} ORDER BY updated_at DESC, display_name ASC`)).map(safeView) })],
  ['GET', '/api/admin/integrations/once/deliveries', ADMINS, async () => ({ items: await q(`SELECT s.release_id, r.title, u.username AS artist, s.state, s.error_code, s.updated_at FROM once_release_submissions s JOIN releases r ON r.id=s.release_id JOIN users u ON u.id=r.owner_id ORDER BY s.updated_at DESC LIMIT 100`) })],
  ['POST', '/api/admin/integrations/once/royalties', ADMINS, async ({ user, body }) => {
    await limit(`once-royalty-fetch:${user!.id}`, 20, 3600)
    const period = typeof body.period === 'string' ? body.period.trim() : ''
    const environment = body.environment ?? 'production'
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw bad('Choose a reporting month in YYYY-MM format.', { period: 'invalid' })
    if (environment !== 'production' && environment !== 'sandbox') throw bad('Choose a valid ONCE environment.', { environment: 'invalid' })
    const integration = await q1(`SELECT credentials_ciphertext, credentials_iv, credentials_auth_tag FROM platform_integrations WHERE provider_key='once_app' AND environment=$1 AND enabled=true AND credentials_ciphertext IS NOT NULL LIMIT 1`, [environment])
    if (!integration) throw conflict(`Enable the ${environment} ONCE integration before fetching royalties.`, 'once_not_enabled')
    const rows = await fetchOnceRoyaltyRows(decryptIntegrationCredentials(integration), period)
    const existing = await q1(`SELECT id FROM statements WHERE source='once_app' AND environment=$1 AND period=$2 AND status='committed' LIMIT 1`, [environment, period])
    return { environment, period, rows, count: rows.length, already_imported: Boolean(existing), existing_statement_id: existing?.id ?? null }
  }],
  ['POST', '/api/admin/integrations/once/deliveries/:releaseId/retry', ADMINS, async ({ user, params, ip }) => {
    const releaseId = mustUuid(params.releaseId)
    const enabled = await q1(`SELECT 1 FROM platform_integrations WHERE provider_key='once_app' AND environment='production' AND enabled=true AND credentials_ciphertext IS NOT NULL LIMIT 1`)
    if (!enabled) throw conflict('Enable the configured ONCE integration before retrying a failed request.', 'once_not_enabled')
    const requeued = await q1(`UPDATE once_release_submissions s SET state='queued',error_code=NULL,updated_at=now() FROM releases r WHERE s.release_id=$1 AND r.id=s.release_id AND r.status='approved' AND s.state IN ('failed','queued') RETURNING s.release_id`, [releaseId])
    if (!requeued) throw conflict('Only a queued or definitively failed submission for an approved release can be sent. Unknown submissions are never retried automatically.', 'once_retry_not_allowed')
    const result = await submitApprovedReleaseToOnce(releaseId)
    await audit(user!.id, 'once.release_retry', releaseId, { state: result.state }, ip)
    return { delivery: result }
  }],
  ['POST', '/api/admin/integrations', ADMINS, async ({ user, body, ip }) => {
    const input = readInput(body)
    const encrypted = input.credentials ? encryptCredentials(input.credentials) : null
    const row = await q1(`INSERT INTO platform_integrations (provider_key, display_name, environment, status, enabled, credentials_ciphertext, credentials_iv, credentials_auth_tag, credential_fields, settings, created_by, updated_by) VALUES ($1,$2,$3,$4,false,$5,$6,$7,$8,$9,$10,$10) RETURNING id, provider_key, display_name, environment, status, enabled, credentials_ciphertext IS NOT NULL AS has_credentials, credential_fields, settings, last_checked_at, last_error_code, created_at, updated_at`, [input.providerKey, input.displayName, input.environment, encrypted ? 'pending' : 'not_connected', encrypted?.ciphertext ?? null, encrypted?.iv ?? null, encrypted?.authTag ?? null, JSON.stringify(encrypted?.fields ?? []), JSON.stringify(input.settings), user!.id])
    await recordIntegrationAudit(user!.id, row!.id, 'integration.created', { provider_key: input.providerKey, environment: input.environment, credentials_saved: Boolean(encrypted) }, ip)
    await audit(user!.id, 'integration.created', row!.id, { provider_key: input.providerKey, environment: input.environment, credentials_saved: Boolean(encrypted) }, ip)
    return { integration: safeView(row!) }
  }],
  ['PUT', '/api/admin/integrations/:id', ADMINS, async ({ user, params, body, ip }) => {
    const id = mustUuid(params.id)
    const existing = await q1(`SELECT id, provider_key, display_name, environment, status, enabled, credentials_ciphertext IS NOT NULL AS has_credentials FROM platform_integrations WHERE id=$1`, [id])
    if (!existing) throw notFound('Integration not found.')
    const input = readInput(body, true)
    const providerKey = body.provider_key === undefined ? existing.provider_key : input.providerKey
    const displayName = body.display_name === undefined ? existing.display_name : input.displayName
    const environment = body.environment === undefined ? existing.environment : input.environment
    const encrypted = input.credentials ? encryptCredentials(input.credentials) : null
    const row = await q1(`UPDATE platform_integrations SET provider_key=$2, display_name=$3, environment=$4, settings=$5, credentials_ciphertext=COALESCE($6, credentials_ciphertext), credentials_iv=COALESCE($7, credentials_iv), credentials_auth_tag=COALESCE($8, credentials_auth_tag), credential_fields=CASE WHEN $9::jsonb IS NULL THEN credential_fields ELSE $9::jsonb END, status=CASE WHEN $6 IS NOT NULL THEN 'pending' WHEN status='revoked' AND credentials_ciphertext IS NOT NULL THEN 'pending' ELSE status END, updated_by=$10, updated_at=now() WHERE id=$1 RETURNING id, provider_key, display_name, environment, status, enabled, credentials_ciphertext IS NOT NULL AS has_credentials, credential_fields, settings, last_checked_at, last_error_code, created_at, updated_at`, [id, providerKey, displayName, environment, JSON.stringify(input.settings), encrypted?.ciphertext ?? null, encrypted?.iv ?? null, encrypted?.authTag ?? null, encrypted ? JSON.stringify(encrypted.fields) : null, user!.id])
    const metadata = { provider_key: providerKey, environment, credentials_rotated: Boolean(encrypted) }
    await recordIntegrationAudit(user!.id, id, encrypted ? 'integration.credentials_rotated' : 'integration.updated', metadata, ip)
    await audit(user!.id, encrypted ? 'integration.credentials_rotated' : 'integration.updated', id, metadata, ip)
    return { integration: safeView(row!) }
  }],
  ['PATCH', '/api/admin/integrations/:id/enabled', ADMINS, async ({ user, params, body, ip }) => {
    const id = mustUuid(params.id)
    if (typeof body.enabled !== 'boolean') throw bad('Choose whether the integration is enabled.', { enabled: 'invalid' })
    const existing = await q1(`SELECT id, provider_key, credentials_ciphertext, credentials_iv, credentials_auth_tag, credentials_ciphertext IS NOT NULL AS has_credentials FROM platform_integrations WHERE id=$1`, [id])
    if (!existing) throw notFound('Integration not found.')
    if (body.enabled && !existing.has_credentials) throw bad('Save credentials before enabling this integration.', { credentials: 'required' })
    if (body.enabled && existing.provider_key === 'once_app') {
      const credentials = decryptIntegrationCredentials(existing)
      const token = credentials.api_key ?? credentials.token
      if (!token?.startsWith('once_pat_')) throw bad('Save a valid ONCE personal access token before enabling this integration.', { credentials: 'invalid_once_token' })
    }
    const status = body.enabled ? 'pending' : 'disabled'
    const row = await q1(`UPDATE platform_integrations SET enabled=$2, status=$3, updated_by=$4, updated_at=now() WHERE id=$1 RETURNING id, provider_key, display_name, environment, status, enabled, credentials_ciphertext IS NOT NULL AS has_credentials, credential_fields, settings, last_checked_at, last_error_code, created_at, updated_at`, [id, body.enabled, status, user!.id])
    const metadata = { enabled: body.enabled }
    await recordIntegrationAudit(user!.id, id, 'integration.enabled_changed', metadata, ip)
    await audit(user!.id, 'integration.enabled_changed', id, metadata, ip)
    return { integration: safeView(row!) }
  }],
  ['POST', '/api/admin/integrations/:id/disconnect', ADMINS, async ({ user, params, ip }) => {
    const id = mustUuid(params.id)
    const row = await q1(`UPDATE platform_integrations SET status='revoked', enabled=false, credentials_ciphertext=NULL, credentials_iv=NULL, credentials_auth_tag=NULL, credential_fields='[]'::jsonb, last_error_code=NULL, updated_by=$2, updated_at=now() WHERE id=$1 RETURNING id, provider_key, display_name, environment, status, enabled, false AS has_credentials, credential_fields, settings, last_checked_at, last_error_code, created_at, updated_at`, [id, user!.id])
    if (!row) throw notFound('Integration not found.')
    await recordIntegrationAudit(user!.id, id, 'integration.disconnected', { credentials_removed: true }, ip)
    await audit(user!.id, 'integration.disconnected', id, { credentials_removed: true }, ip)
    return { integration: safeView(row) }
  }],
]
