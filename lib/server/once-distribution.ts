import { createDecipheriv, createHash } from 'node:crypto'
import { q, q1, tx } from './db'
import { bad, HttpError } from './http'
import { presign, r2Config } from './r2'
import type { Row } from './db'

export function decryptIntegrationCredentials(row: Row): Record<string, string> {
  const configuredKey = process.env.INTEGRATION_ENCRYPTION_KEY
  if (!configuredKey || configuredKey.length < 32) throw new HttpError(503, 'integration_encryption_unavailable', 'Credential encryption is not configured.')
  try {
    const decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(configuredKey).digest(), Buffer.from(row.credentials_iv, 'base64'))
    decipher.setAuthTag(Buffer.from(row.credentials_auth_tag, 'base64'))
    const clear = Buffer.concat([decipher.update(Buffer.from(row.credentials_ciphertext, 'base64')), decipher.final()]).toString('utf8')
    const value = JSON.parse(clear)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid')
    return value as Record<string, string>
  } catch {
    throw new HttpError(503, 'integration_credentials_invalid', 'The ONCE integration credentials could not be opened.')
  }
}

export function isLegalWriterName(value: unknown) {
  if (typeof value !== 'string') return false
  const name = value.trim()
  const parts = name.split(/[\s-]+/).filter(Boolean)
  return name.length >= 5 && name.length <= 160 && !name.includes(',') && parts.length >= 2 && parts.every((part) => /^[A-Za-zÀ-ÖØ-öø-ÿ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]+)*$/.test(part))
}

export type OnceRoyaltyRow = { isrc: string; store: string; territory: string; period: string; units: number; amount_cents: number }

function usdCents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  let raw = String(value).trim()
  const parenthesized = /^\(.*\)$/.test(raw)
  if (parenthesized) raw = raw.slice(1, -1)
  raw = raw.replace(/^\$/, '').replace(/^\-\$/, '-').replace(/\s/g, '')
  const match = raw.match(/^(-)?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/)
  if (!match) return null
  const cents = BigInt(match[2].replaceAll(',', '')) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))
  const signed = parenthesized || match[1] ? -cents : cents
  const result = Number(signed)
  return Number.isSafeInteger(result) ? result : null
}

function records(value: unknown): Record<string, unknown>[] | null {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : null
}

function firstValue(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key]
  return undefined
}

function textValue(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const item = value as Record<string, unknown>
    return textValue(firstValue(item, ['name', 'code', 'value']))
  }
  return ''
}

export function normalizeOnceRoyaltyPage(payload: unknown, requestedPeriod: string) {
  const root = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const data = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? root.data as Record<string, unknown> : null
  const pagination = root.pagination && typeof root.pagination === 'object' ? root.pagination as Record<string, unknown> : data?.pagination && typeof data.pagination === 'object' ? data.pagination as Record<string, unknown> : {}
  const lines = records(root.lines) ?? records(root.items) ?? records(root.data) ?? records(data?.lines) ?? records(data?.items)
  if (!lines) throw new HttpError(502, 'once_royalty_response_invalid', 'ONCE returned an unreadable royalty report.')
  const nextCursor = textValue(firstValue(root, ['next_cursor', 'nextCursor']) ?? firstValue(pagination, ['next_cursor', 'nextCursor']))
  const hasMore = root.has_more === true || root.hasMore === true || pagination.has_more === true || pagination.hasMore === true
  const rows = lines.map((line): OnceRoyaltyRow => {
    const amount = firstValue(line, ['amountDueUsd', 'amount_due_usd', 'netUsd', 'net_usd', 'netAmountUsd', 'net_amount_usd'])
    const linePeriod = textValue(firstValue(line, ['period', 'month', 'reporting_period']))
    const period = /^\d{4}-\d{2}/.test(linePeriod) ? linePeriod.slice(0, 7) : requestedPeriod
    const unitsValue = Number(firstValue(line, ['units', 'streams', 'plays', 'quantity']) ?? 0)
    return {
      isrc: textValue(firstValue(line, ['isrc', 'ISRC'])).toUpperCase(),
      store: textValue(firstValue(line, ['store', 'dsp', 'platform', 'service'])),
      territory: textValue(firstValue(line, ['territory', 'country_code', 'countryCode', 'country', 'market'])).toUpperCase(),
      period,
      units: Number.isSafeInteger(unitsValue) ? unitsValue : -1,
      amount_cents: usdCents(amount) ?? 0,
    }
  })
  return { rows, nextCursor: nextCursor || null, hasMore }
}

export async function fetchOnceRoyaltyRows(credentials: Record<string, string>, period: string): Promise<OnceRoyaltyRow[]> {
  const token = credentials.api_key ?? credentials.token
  if (typeof token !== 'string' || !token.startsWith('once_pat_')) throw new HttpError(503, 'once_credentials_missing', 'Save a valid ONCE personal access token in the ONCE integration credentials.')
  const rows: OnceRoyaltyRow[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (let page = 0; page < 40; page++) {
    const url = new URL('https://once.app/v1/royalties/lines')
    url.searchParams.set('from', period)
    url.searchParams.set('to', period)
    url.searchParams.set('limit', '500')
    if (cursor) url.searchParams.set('cursor', cursor)
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new HttpError(response.status >= 500 ? 503 : 400, `once_royalties_http_${response.status}`, response.status === 403 ? 'ONCE royalty exports are not enabled for this account.' : 'ONCE could not return royalty lines for that period.')
    const payload = await response.json().catch(() => null)
    const pageData = normalizeOnceRoyaltyPage(payload, period)
    rows.push(...pageData.rows)
    if (rows.length > 20_000) throw new HttpError(413, 'once_royalty_report_too_large', 'Split this ONCE report into shorter periods before importing.')
    if (!pageData.hasMore && !pageData.nextCursor) return rows
    if (!pageData.nextCursor || seen.has(pageData.nextCursor)) throw new HttpError(502, 'once_royalty_pagination_invalid', 'ONCE returned incomplete royalty pagination data.')
    seen.add(pageData.nextCursor)
    cursor = pageData.nextCursor
  }
  throw new HttpError(413, 'once_royalty_report_too_large', 'Split this ONCE report into shorter periods before importing.')
}

export async function queueOnceSubmission(d: { q: (sql: string, params?: unknown[]) => Promise<Row[]> }, releaseId: string) {
  const integration = await d.q(`SELECT id FROM platform_integrations WHERE provider_key='once_app' AND environment='production' AND enabled=true AND credentials_ciphertext IS NOT NULL LIMIT 1`)
  if (!integration.length) return false
  await d.q(`INSERT INTO once_release_submissions (release_id, state) VALUES ($1,'queued') ON CONFLICT (release_id) DO NOTHING`, [releaseId])
  return true
}

export async function submitApprovedReleaseToOnce(releaseId: string) {
  const integration = await q1(`SELECT id, credentials_ciphertext, credentials_iv, credentials_auth_tag FROM platform_integrations WHERE provider_key='once_app' AND environment='production' AND enabled=true AND credentials_ciphertext IS NOT NULL LIMIT 1`)
  if (!integration) return { state: 'not_enabled' as const }

  const claimed = await tx(async (d) => {
    await d.q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`once-release:${releaseId}`])
    const job = await d.q1(`SELECT state FROM once_release_submissions WHERE release_id=$1 FOR UPDATE`, [releaseId])
    if (!job || job.state !== 'queued' && job.state !== 'failed') return null
    const updated = await d.q1(`UPDATE once_release_submissions SET state='processing', attempts=attempts+1, error_code=NULL, updated_at=now() WHERE release_id=$1 RETURNING attempts`, [releaseId])
    return updated
  })
  if (!claimed) return { state: 'already_processed' as const }

  let submissionRequestStarted = false
  try {
    const credentials = decryptIntegrationCredentials(integration)
    const token = credentials.api_key ?? credentials.token
    if (typeof token !== 'string' || !token.startsWith('once_pat_')) throw new HttpError(503, 'once_credentials_missing', 'Save a valid ONCE personal access token in the ONCE integration credentials.')

    const release = await q1(`SELECT r.*, f.key AS artwork_key FROM releases r LEFT JOIN files f ON f.id=r.artwork_file_id WHERE r.id=$1 AND r.status='approved'`, [releaseId])
    if (!release) throw new HttpError(409, 'release_not_approved', 'Only an approved release can be sent to ONCE.')
    const tracks = await q(`SELECT t.id,t.position,t.title,t.isrc,t.explicit,t.instrumental,t.preview_start,t.songwriters,f.key AS audio_key
      FROM tracks t JOIN files f ON f.id=t.audio_file_id WHERE t.release_id=$1 ORDER BY t.position`, [releaseId])
    const selectedStores = await q(`SELECT s.name FROM release_stores rs JOIN stores s ON s.id=rs.store_id WHERE rs.release_id=$1 ORDER BY s.name`, [releaseId])
    if (!tracks.length || tracks.some((track) => !Array.isArray(track.songwriters) || !track.songwriters.length || track.songwriters.some((writer: unknown) => !isLegalWriterName((writer as { name?: unknown })?.name)))) {
      throw bad('Every track needs at least one songwriter legal name before ONCE submission.', { songwriters: 'required' })
    }
    if (!release.artwork_key) throw bad('Release artwork is required before ONCE submission.', { artwork: 'required' })
    const cfg = r2Config()
    if (cfg.missing.length) throw new HttpError(503, 'storage_unavailable', 'Release media storage is not configured.')
    if (!selectedStores.length) throw bad('Choose at least one distribution store before ONCE submission.', { stores: 'required' })
    const listResponse = await fetch('https://once.app/v1/distribution-stores', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
    if (!listResponse.ok) throw new HttpError(listResponse.status >= 500 ? 503 : 400, `once_stores_http_${listResponse.status}`, 'Could not load ONCE distribution stores.')
    const listData = await listResponse.json().catch(() => null) as unknown
    const remoteStores = Array.isArray(listData) ? listData : listData && typeof listData === 'object' ? ((listData as Record<string, unknown>).items ?? (listData as Record<string, unknown>).distribution_stores) : null
    if (!Array.isArray(remoteStores)) throw new HttpError(503, 'once_stores_response_invalid', 'ONCE returned an unreadable store list.')
    const normalizeStore = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
    const storeIds = selectedStores.map(({ name }) => {
      const match = remoteStores.find((remote: any) => typeof remote?.name === 'string' && normalizeStore(remote.name) === normalizeStore(name))
      return typeof match?.id === 'string' || typeof match?.id === 'number' ? String(match.id) : null
    })
    if (storeIds.some((id) => id === null)) throw bad('At least one selected Kally store has no matching ONCE store. Update the store names before enabling automatic delivery.', { stores: 'mapping_missing' })
    const mediaUrl = (key: string) => presign({ method: 'GET', key, expires: 900, cfg })
    const primaryArtist = Array.isArray(release.primary_artists) ? release.primary_artists.join(', ') : String(release.primary_artists ?? '')
    const payload = {
      release: {
        title: release.title,
        type: release.type,
        upc: release.upc,
        primary_artist_name: primaryArtist,
        featured_artists: release.featured_artists,
        distribution_store_ids: storeIds,
        release_date: release.release_date,
        original_release_date: release.original_release_date,
        genre: release.genre,
        subgenre: release.subgenre,
        audio_language: release.language,
        label_name: release.label_name,
        p_line: release.p_line,
        c_line: release.c_line,
        explicit_flag: release.explicit,
        territories: release.territories,
        cover_art_file_url: mediaUrl(release.artwork_key),
      },
      tracks: tracks.map((track) => ({
        title: track.title,
        primary_artist_name: primaryArtist,
        isrc: track.isrc,
        explicit_flag: track.explicit,
        instrumental: track.instrumental,
        preview_start: track.preview_start,
        audio_file_url: mediaUrl(track.audio_key),
        writers: track.songwriters,
      })),
    }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const quoteResponse = await fetch('https://once.app/v1/releases/quote', { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000) })
    if (!quoteResponse.ok) {
      await q(`UPDATE once_release_submissions SET state='failed',error_code=$2,updated_at=now(),completed_at=now() WHERE release_id=$1`, [releaseId, `quote_http_${quoteResponse.status}`])
      return { state: 'failed' as const }
    }
    const quote = await quoteResponse.json().catch(() => null) as Record<string, any> | null
    if (!quote || typeof quote.submittable !== 'boolean' || typeof quote.balance?.covered !== 'boolean') throw new HttpError(503, 'quote_response_invalid', 'ONCE returned an incomplete credit quote; no release was sent.')
    if (!quote.submittable || !quote.balance.covered || (Array.isArray(quote.blockers) && quote.blockers.length > 0)) {
      const code = !quote.balance.covered ? 'insufficient_once_credits' : 'once_release_blocked'
      await q(`UPDATE once_release_submissions SET state='failed',error_code=$2,updated_at=now(),completed_at=now() WHERE release_id=$1`, [releaseId, code])
      return { state: 'failed' as const }
    }
    submissionRequestStarted = true
    const response = await fetch('https://once.app/v1/releases', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': `kally-release-${releaseId}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    })
    const responseData = await response.json().catch(() => ({})) as Record<string, any>
    if (!response.ok) {
      const definiteRejection = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
      const state = definiteRejection ? 'failed' : 'unknown'
      await q(`UPDATE once_release_submissions SET state=$2,error_code=$3,updated_at=now(),completed_at=CASE WHEN $2='failed' THEN now() ELSE completed_at END WHERE release_id=$1`, [releaseId, state, `http_${response.status}`])
      return { state }
    }
    const externalId = responseData.release?.id ?? responseData.id ?? null
    await q(`UPDATE once_release_submissions SET state='submitted',external_release_id=$2,error_code=NULL,completed_at=now(),updated_at=now() WHERE release_id=$1`, [releaseId, typeof externalId === 'string' ? externalId.slice(0, 200) : null])
    return { state: 'submitted' as const }
  } catch (error) {
    const state = submissionRequestStarted ? 'unknown' : 'failed'
    const code = error instanceof HttpError ? error.code : 'network_or_response_unknown'
    await q(`UPDATE once_release_submissions SET state=$2,error_code=$3,updated_at=now(),completed_at=CASE WHEN $2='failed' THEN now() ELSE completed_at END WHERE release_id=$1`, [releaseId, state, code])
    return { state }
  }
}
