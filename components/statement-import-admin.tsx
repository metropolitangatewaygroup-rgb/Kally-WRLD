'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { FileText } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'
import { parseRoyaltyCsv } from '@/lib/royalty-csv'

const SOURCES = [
  { key: 'once_app', label: 'ONCE' },
  { key: 'spotify', label: 'Spotify' },
  { key: 'apple_music', label: 'Apple Music' },
  { key: 'youtube_music', label: 'YouTube Music' },
  { key: 'amazon_music', label: 'Amazon Music' },
  { key: 'tidal', label: 'TIDAL' },
  { key: 'deezer', label: 'Deezer' },
  { key: 'boomplay', label: 'Boomplay' },
  { key: 'audiomack', label: 'Audiomack' },
  { key: 'shazam', label: 'Shazam' },
  { key: 'other', label: 'Other DSP' },
] as const

const FIELDS = ['isrc', 'store', 'territory', 'period', 'units', 'amount_usd'] as const
type Field = (typeof FIELDS)[number]
type OnceRoyaltyRow = { isrc: string; store: string; territory: string; period: string; units: number; amount_cents: number }
type Preview = {
  source: string
  environment: 'production' | 'sandbox'
  filename: string
  rows: number
  matched: number
  unmatched: { row: number; isrc: string; error: string }[]
  matched_rows: { isrc: string; store: string; territory: string; period: string; units: number; amount_cents: number }[]
}

const responseSchema = z.object({
  source: z.string(),
  environment: z.enum(['production', 'sandbox']),
  filename: z.string(),
  rows: z.number(),
  matched: z.number(),
  unmatched: z.array(z.object({ row: z.number(), isrc: z.string(), error: z.string() })),
  matched_rows: z.array(z.object({ isrc: z.string(), store: z.string(), territory: z.string(), period: z.string(), units: z.number(), amount_cents: z.number() })),
})
const statementSchema = z.object({ statement: z.object({ id: z.string(), filename: z.string(), source: z.string(), environment: z.enum(['production', 'sandbox']), rows: z.number(), matched: z.number(), created_at: z.string(), reversed: z.boolean() }) })
const onceRowsSchema = z.object({ environment: z.enum(['production', 'sandbox']), period: z.string(), count: z.number(), already_imported: z.boolean(), existing_statement_id: z.string().nullable(), rows: z.array(z.object({ isrc: z.string(), store: z.string(), territory: z.string(), period: z.string(), units: z.number(), amount_cents: z.number() })) })
const sourceLabel = (source: string) => SOURCES.find((item) => item.key === source)?.label ?? 'Other DSP'
const fieldAliases: Record<Field, string[]> = {
  isrc: ['isrc', 'track isrc', 'recording code'],
  store: ['store', 'service', 'dsp', 'platform'],
  territory: ['territory', 'country', 'market', 'country code'],
  period: ['period', 'reporting period', 'month', 'royalty month'],
  units: ['units', 'streams', 'plays', 'quantity'],
  amount_usd: ['amount_usd', 'net amount usd', 'net revenue usd', 'royalty amount usd', 'usd net'],
}
const normalizeHeader = (value: string) => value.trim().toLowerCase().replace(/[()]/g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
const formatUsd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)

function suggestedMapping(headers: string[]): Record<Field, string> {
  return Object.fromEntries(FIELDS.map((field) => {
    const aliases = fieldAliases[field].map(normalizeHeader)
    return [field, headers.find((header) => aliases.includes(normalizeHeader(header))) ?? '']
  })) as Record<Field, string>
}

function parseUsdCents(value: string) {
  let amount = value.trim()
  const accountingNegative = /^\(.*\)$/.test(amount)
  if (accountingNegative) amount = amount.slice(1, -1)
  amount = amount.replace(/^\$/, '').replace(/^-\$/, '-').replace(/\s/g, '')
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount)) return 0
  const cents = Math.round(Number(amount.replaceAll(',', '')) * 100)
  return accountingNegative ? -Math.abs(cents) : cents
}

export function StatementImportAdmin() {
  const qc = useQueryClient()
  const [source, setSource] = useState<(typeof SOURCES)[number]['key']>('spotify')
  const [filename, setFilename] = useState('royalties.csv')
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<string[][]>([])
  const [mapping, setMapping] = useState<Record<Field, string>>({ isrc: '', store: '', territory: '', period: '', units: '', amount_usd: '' })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [onceRows, setOnceRows] = useState<OnceRoyaltyRow[] | null>(null)
  const [onceAlreadyImported, setOnceAlreadyImported] = useState(false)
  const [oncePeriod, setOncePeriod] = useState(() => new Date().toISOString().slice(0, 7))
  const [onceEnvironment, setOnceEnvironment] = useState<'production' | 'sandbox'>('production')
  const [busy, setBusy] = useState(false)

  async function loadFile(file?: File) {
    if (!file) return
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      toast.error('Choose a non-empty CSV file under 10 MB.')
      return
    }
    try {
      const parsed = parseRoyaltyCsv(await file.text())
      if (!parsed.rows.length) throw new Error('The CSV has headers but no data rows.')
      setFilename(file.name.slice(0, 160))
      setHeaders(parsed.headers)
      setRows(parsed.rows)
      setMapping(suggestedMapping(parsed.headers))
      setPreview(null)
    } catch (error) {
      setHeaders([])
      setRows([])
      setPreview(null)
      toast.error(error instanceof Error ? error.message : 'Could not read that CSV.')
    }
  }

  function normalizedRows() {
    if (source === 'once_app' && onceRows) return onceRows
    const indexes = Object.fromEntries(FIELDS.map((field) => [field, headers.indexOf(mapping[field])])) as Record<Field, number>
    return rows.map((row) => {
      const rawAmount = indexes.amount_usd >= 0 ? row[indexes.amount_usd] ?? '' : ''
      const store = indexes.store >= 0 ? row[indexes.store]?.trim() : sourceLabel(source)
      return {
        isrc: indexes.isrc >= 0 ? row[indexes.isrc]?.trim() : '',
        store: store || sourceLabel(source),
        territory: indexes.territory >= 0 ? row[indexes.territory]?.trim() : '',
        period: indexes.period >= 0 ? row[indexes.period]?.trim() : '',
        units: indexes.units >= 0 && row[indexes.units]?.trim() ? Number(row[indexes.units]) : 0,
        amount_cents: parseUsdCents(rawAmount),
      }
    })
  }

  async function fetchOnceReport() {
    setBusy(true)
    setPreview(null)
    try {
      const result = await api.post('/api/admin/integrations/once/royalties', { period: oncePeriod, environment: onceEnvironment }, onceRowsSchema)
      setOnceRows(result.rows)
      setOnceAlreadyImported(result.already_imported)
      setFilename(`royalties-${result.period}.json`)
      toast.success(`${result.count} ONCE royalty line(s) fetched for review.`)
    } catch (error) {
      setOnceRows(null)
      setOnceAlreadyImported(false)
      toast.error(error instanceof Error ? error.message : 'Could not fetch ONCE royalties.')
    } finally {
      setBusy(false)
    }
  }

  async function runPreview() {
    if (source === 'once_app' ? !onceRows?.length : !rows.length || !mapping.isrc || !mapping.territory || !mapping.period || !mapping.amount_usd) {
      toast.error(source === 'once_app' ? 'Fetch an ONCE report first.' : 'Map ISRC, territory, reporting period, and net amount (USD) first.')
      return
    }
    setBusy(true)
    try {
      const result = await api.post('/api/admin/statements/dry-run', { source, environment: source === 'once_app' ? onceEnvironment : 'production', ...(source === 'once_app' ? { report_period: oncePeriod } : {}), filename, csvRows: normalizedRows() }, responseSchema)
      setPreview(result)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not preview this statement.')
    } finally {
      setBusy(false)
    }
  }

  async function commitStatement() {
    if (!preview || preview.environment !== 'production' || (source === 'once_app' && onceAlreadyImported) || preview.unmatched.length || !preview.matched) return
    const corrections = preview.matched_rows.filter((row) => row.amount_cents < 0).length
    if (!window.confirm(`Import ${preview.matched} matched rows from ${sourceLabel(source)} into the live royalty ledger?${corrections ? ` This includes ${corrections} negative correction row(s).` : ''} A committed statement is reversed with a separate ledger entry, not edited.`)) return
    setBusy(true)
    try {
      await api.post('/api/admin/statements/commit', { source, environment: preview.environment, ...(source === 'once_app' ? { report_period: oncePeriod } : {}), filename, csvRows: normalizedRows() }, statementSchema)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['statement-imports'] }),
        qc.invalidateQueries({ queryKey: ['ledger'] }),
        qc.invalidateQueries({ queryKey: ['royalty-summary'] }),
      ])
      setPreview(null)
      setRows([])
      setHeaders([])
      setOnceRows(null)
      toast.success('Official statement committed to the royalty ledger.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not commit this statement.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="page-header"><div><div className="eyebrow">ACCOUNTING · STATEMENTS</div><h1 className="font-serif">Royalty reconciliation</h1><p>Import an official DSP statement, match it to Kally ISRCs, then post the signed net amounts to the ledger.</p></div></div>
    <section className="panel narrow">
      <h2>Import a source statement</h2>
      <p className="muted-copy">Fetch ONCE report lines with the encrypted provider credential or upload another DSP&apos;s official CSV. Preview ISRC matches and accepted splits before any production ledger post. Gross revenue and stream counts are never treated as payable earnings; signed net corrections are preserved.</p>
      <div className="form-stack">
        <label>DSP source<select value={source} onChange={(event) => { setSource(event.target.value as typeof source); setPreview(null); setOnceRows(null); setOnceAlreadyImported(false) }}>{SOURCES.map((item) => <option value={item.key} key={item.key}>{item.label}</option>)}</select></label>
        {source === 'once_app' ? <div className="form-stack">
          <div className="form-grid"><label htmlFor="once-report-environment">ONCE account<select id="once-report-environment" value={onceEnvironment} onChange={(event) => { setOnceEnvironment(event.target.value as typeof onceEnvironment); setOnceRows(null); setOnceAlreadyImported(false); setPreview(null) }}><option value="production">Production account</option><option value="sandbox">Sandbox account (preview only)</option></select></label><label htmlFor="once-report-period">Reporting month<input id="once-report-period" type="month" value={oncePeriod} onChange={(event) => { setOncePeriod(event.target.value); setOnceRows(null); setOnceAlreadyImported(false); setPreview(null) }} required /></label></div>
          <button className="button button-outline" type="button" disabled={busy || !oncePeriod} onClick={() => void fetchOnceReport()}>{busy ? 'Fetching ONCE report…' : 'Fetch ONCE royalty lines'} <FileText /></button>
          {onceRows && <><p className="field-help">Fetched {onceRows.length.toLocaleString()} lines for {oncePeriod}. Review the mapped release matches before posting. ONCE&apos;s gross values are not used; only net amount-due fields are eligible.</p>{onceAlreadyImported && <div className="inline-error">This ONCE month has already been committed. Reverse its statement before importing a corrected version.</div>}<button className="button button-outline" type="button" disabled={busy || onceRows.length === 0} onClick={() => void runPreview()}>{busy ? 'Checking rows…' : 'Validate and preview'} <FileText /></button></>}
        </div> : <label>Statement CSV<input type="file" accept=".csv,text/csv" onChange={(event) => void loadFile(event.target.files?.[0])} /></label>}
        {source !== 'once_app' && headers.length > 0 && <>
          <p className="field-help">{filename} · {rows.length.toLocaleString()} rows. Map report columns. Store defaults to the selected DSP when the report is already platform-specific; units are informational and may be left unmapped.</p>
          <div className="form-grid">{FIELDS.map((field) => <label key={field}>{field === 'amount_usd' ? 'Net amount (USD)' : field === 'units' ? 'Units (optional)' : field === 'period' ? 'Reporting period' : field === 'store' ? 'Store (optional)' : field}<select value={mapping[field]} onChange={(event) => { setMapping((current) => ({ ...current, [field]: event.target.value })); setPreview(null) }}><option value="">{field === 'units' || field === 'store' ? 'Use default / skip' : 'Choose column'}</option>{headers.map((header) => <option value={header} key={`${field}-${header}`}>{header}</option>)}</select></label>)}</div>
          <button className="button button-outline" disabled={busy} onClick={() => void runPreview()}>{busy ? 'Checking rows…' : 'Validate and preview'} <FileText /></button>
        </>}
      </div>
      {preview && <div className="form-stack" aria-live="polite">
        <div className={preview.unmatched.length ? 'inline-error' : 'inline-success'}>{preview.matched} of {preview.rows} rows matched · {formatUsd(preview.matched_rows.reduce((total, row) => total + row.amount_cents, 0))} net USD · {sourceLabel(preview.source)}</div>
        {preview.matched_rows.length > 0 && <div className="table-rows">{preview.matched_rows.slice(0, 8).map((row, index) => <div className="simple-row" key={`${row.isrc}-${row.period}-${index}`}><div><b>{row.isrc}</b><small>{row.store} · {row.territory} · {row.period}</small></div><b>{formatUsd(row.amount_cents)}</b></div>)}</div>}
        {preview.unmatched.length > 0 && <div className="inline-error">{preview.unmatched.length} row(s) need correction before commit.{preview.unmatched.slice(0, 5).map((row) => <div key={`${row.row}-${row.isrc}`}>Row {row.row} · {row.isrc || 'No ISRC'}: {row.error}</div>)}</div>}
        {preview.environment === 'sandbox' ? <div className="inline-success">Sandbox preview only. Sandbox figures cannot be posted to Kally&apos;s production ledger.</div> : <button className="button button-red" disabled={busy || (source === 'once_app' && onceAlreadyImported) || preview.unmatched.length > 0 || preview.matched === 0} onClick={() => void commitStatement()}>{busy ? 'Committing…' : 'Commit to live ledger'}</button>}
      </div>}
    </section>
    <StatementImportHistory />
  </>
}

function StatementImportHistory() {
  const qc = useQueryClient()
  const query = useQuery({ queryKey: ['statement-imports'], queryFn: () => api.get('/api/admin/statements', z.object({ items: z.array(z.object({ id: z.string(), filename: z.string(), source: z.string(), environment: z.enum(['production', 'sandbox']), rows: z.number(), matched: z.number(), created_at: z.string(), reversed: z.boolean().optional() })) })) })
  if (query.isLoading) return <section className="panel"><p role="status">Loading statement history…</p></section>
  if (query.error) return <section className="panel" role="alert"><p>Could not load statement history.</p><button className="button button-outline" onClick={() => void query.refetch()}>Retry</button></section>
  return <section className="panel"><h2>Statement history</h2>{query.data!.items.length ? query.data!.items.map((item) => <div className="simple-row" key={item.id}><FileText /><div><b>{item.filename}</b><small>{item.source.replaceAll('_', ' ')} · {item.environment} · {item.matched} matched of {item.rows} rows · {new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(item.created_at))}</small></div><button className="button button-danger" disabled={item.reversed} onClick={async () => { if (item.reversed || !window.confirm(`Reverse earnings from ${item.filename}? This appends reversal rows to the ledger.`)) return; try { await api.post(`/api/admin/statements/${item.id}/reverse`, { reason: 'Admin reversal' }, z.object({ statement: z.object({ id: z.string(), filename: z.string(), rows: z.number(), matched: z.number(), created_at: z.string(), reversed: z.boolean().optional() }) })); await Promise.all([query.refetch(), qc.invalidateQueries({ queryKey: ['ledger'] }), qc.invalidateQueries({ queryKey: ['royalty-summary'] })]); toast.success('Statement reversed with append-only ledger entries.') } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not reverse this statement.') } }}>{item.reversed ? 'Reversed' : 'Reverse import'}</button></div>) : <p className="muted-copy">No statements imported yet.</p>}</section>
}
