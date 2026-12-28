import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchOnceRoyaltyRows, normalizeOnceRoyaltyPage } from '../lib/server/once-distribution'

test('normalizes ONCE royalty lines using net amount due, never gross revenue', () => {
  const result = normalizeOnceRoyaltyPage({
    data: {
      lines: [
        { isrc: 'USABC2600001', store: 'Spotify', territory: 'US', amountDueUsd: '12.34', units: 1200, period: '2026-11' },
        { isrc: 'USABC2600002', store: 'Apple Music', territory: 'GB', amountDueUsd: '(1.05)', streams: 3 },
        { isrc: 'USABC2600003', store: 'YouTube Music', territory: 'CA', grossUsd: '99.99', sharePct: 40 },
      ],
      pagination: { has_more: false },
    },
  }, '2026-11')

  assert.deepEqual(result.rows, [
    { isrc: 'USABC2600001', store: 'Spotify', territory: 'US', period: '2026-11', units: 1200, amount_cents: 1234 },
    { isrc: 'USABC2600002', store: 'Apple Music', territory: 'GB', period: '2026-11', units: 3, amount_cents: -105 },
    { isrc: 'USABC2600003', store: 'YouTube Music', territory: 'CA', period: '2026-11', units: 0, amount_cents: 0 },
  ])
  assert.equal(result.nextCursor, null)
  assert.equal(result.hasMore, false)
})

test('rejects an unrecognized ONCE royalty response shape', () => {
  assert.throws(() => normalizeOnceRoyaltyPage({ unexpected: [] }, '2026-11'), /unreadable royalty report/)
})

test('fetches every cursor page with the encrypted provider token server-side', async () => {
  const originalFetch = globalThis.fetch
  const requests: { url: URL; authorization: string | undefined }[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    requests.push({ url, authorization: new Headers(init?.headers).get('authorization') ?? undefined })
    const body = requests.length === 1
      ? { lines: [{ isrc: 'USABC2600001', store: 'Spotify', territory: 'US', amountDueUsd: '2.50' }], pagination: { next_cursor: 'page-2', has_more: true } }
      : { items: [{ isrc: 'USABC2600002', store: 'Apple Music', territory: 'GB', amountDueUsd: '3.75' }] }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

  try {
    const rows = await fetchOnceRoyaltyRows({ api_key: 'once_pat_test' }, '2026-11')
    assert.equal(rows.length, 2)
    assert.equal(rows[0].amount_cents, 250)
    assert.equal(rows[1].amount_cents, 375)
    assert.equal(requests.length, 2)
    assert.equal(requests[0].authorization, 'Bearer once_pat_test')
    assert.equal(requests[0].url.searchParams.get('from'), '2026-11')
    assert.equal(requests[1].url.searchParams.get('cursor'), 'page-2')
  } finally {
    globalThis.fetch = originalFetch
  }
})
