'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'

export const kcPricesSchema = z.object({
  billing_mode: z.string(),
  items: z.array(z.object({ currency: z.string(), kc_minor: z.number().int(), monthly_minor: z.number().int().nullable(), annual_minor: z.number().int().nullable() })),
  grants: z.object({ monthly: z.number(), annual: z.number() }),
  limits: z.object({ single: z.array(z.number()), ep: z.array(z.number()), album: z.array(z.number()) }),
})
export const walletSchema = z.object({
  balance: z.number().int(),
  lots: z.array(z.object({ id: z.string(), source: z.string(), granted: z.number(), remaining: z.number(), expires_at: z.string().nullable() })),
  ledger: z.array(z.object({ id: z.string(), delta: z.number(), reason: z.string(), memo: z.string(), created_at: z.string() })),
  membership: z.object({ period: z.enum(['monthly', 'annual']), expires_at: z.string() }).nullable(),
  entitlements: z.object({ assistant: z.boolean(), dashboard: z.boolean() }),
})
const checkoutSchema = z.object({ authorizationUrl: z.string().url() })
const money = (minor: number, currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 100)
const day = (v: string) => new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const REASON: Record<string, string> = { purchase: 'Bought KC', membership_grant: 'Membership KC', spend: 'Release submitted', refund: 'Refund', royalty_conversion: 'Royalties converted', promo: 'Added by Kally', adjustment: 'Adjustment', expiry: 'Expired' }

export function KcWallet() {
  const qc = useQueryClient()
  const prices = useQuery({ queryKey: ['kc-prices'], queryFn: () => api.get('/api/kc/prices', kcPricesSchema) })
  const wallet = useQuery({ queryKey: ['kc-wallet'], queryFn: () => api.get('/api/kc/wallet', walletSchema) })
  const [qty, setQty] = useState(5), [currency, setCurrency] = useState('NGN'), [code, setCode] = useState(''), [busy, setBusy] = useState(''), [convertKc, setConvertKc] = useState(1), [confirm, setConfirm] = useState(false)

  if (prices.isLoading || wallet.isLoading) return <div className="app-loading" role="status">Loading your wallet…</div>
  if (prices.error || wallet.error) return <div className="state-panel" role="alert"><strong>Your wallet is unavailable.</strong><button className="button button-outline" onClick={() => { void prices.refetch(); void wallet.refetch() }}>Try again</button></div>
  const p = prices.data!, w = wallet.data!
  const price = p.items.find((i) => i.currency === currency) ?? p.items[0]!
  const discount = code.trim() ? { discountCode: code.trim().toUpperCase() } : {}

  async function go(key: string, path: string, body: unknown) {
    if (busy) return
    setBusy(key)
    try { const c = await api.post(path, body, checkoutSchema); window.location.href = c.authorizationUrl }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Could not start checkout.'); setBusy('') }
  }
  async function convert() {
    if (busy) return
    setBusy('convert')
    try {
      await api.post('/api/kc/convert', { kc: convertKc, confirm: true, idempotency_key: crypto.randomUUID() }, z.object({ ok: z.boolean(), balance: z.number() }))
      toast.success(`${convertKc} KC added to your wallet.`); setConfirm(false); await qc.invalidateQueries()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not convert royalties.') } finally { setBusy('') }
  }

  return <>
    <header className="page-header"><div><span className="eyebrow">MONEY</span><h1>KC wallet</h1><p>1 KC pays for one track. A single is 1–3 tracks, an EP 4–7 and an album 8–29. Bought KC never expires.</p></div></header>
    <div className="content-grid">
      <section className="panel">
        <h2>Balance</h2>
        <p className="metric"><strong>{w.balance}</strong> KC</p>
        {w.lots.length > 0 && <ul className="simple-list">{w.lots.map((l) => <li key={l.id}><b>{l.remaining} KC</b> · {l.source === 'membership' ? 'Membership' : l.source === 'purchase' ? 'Bought' : l.source === 'refund' ? 'Refund' : l.source === 'conversion' ? 'Converted' : 'Added'} · {l.expires_at ? `expires ${day(l.expires_at)}` : 'never expires'}</li>)}</ul>}
      </section>

      <section className="panel">
        <h2>Buy KC</h2>
        <label>Currency<select value={price.currency} onChange={(e) => setCurrency(e.target.value)}>{p.items.map((i) => <option key={i.currency} value={i.currency}>{i.currency}</option>)}</select></label>
        <label>Number of KC<input type="number" min={1} max={500} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1))))} /></label>
        <label>Discount code (optional)<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))} placeholder="KALLY-123456" autoComplete="off" /></label>
        <p className="field-help">{money(price.kc_minor, price.currency)} per KC · total {money(price.kc_minor * qty, price.currency)} before any discount</p>
        <button className="button button-red full" disabled={!!busy} onClick={() => void go('kc', '/api/kc/checkout', { qty, currency: price.currency, ...discount })}>{busy === 'kc' ? 'Opening checkout…' : `Pay ${money(price.kc_minor * qty, price.currency)}`}</button>
      </section>

      <section className="panel">
        <h2>Membership</h2>
        {w.membership ? <p>Active {w.membership.period} membership until <b>{day(w.membership.expires_at)}</b>. Kally assistant and dashboard are unlocked. Renewing extends it.</p> : <p>Unlocks the Kally assistant and your dashboard and includes KC: {p.grants.monthly} KC a month, or {p.grants.annual} KC a year.</p>}
        <div className="plan-grid">
          {(['monthly', 'annual'] as const).map((period) => { const amount = period === 'monthly' ? price.monthly_minor : price.annual_minor; return amount ? <button key={period} type="button" className="plan-card" disabled={!!busy} onClick={() => void go(period, '/api/membership/checkout', { period, currency: price.currency, ...discount })}><b>{period === 'monthly' ? 'Monthly' : 'Yearly'}</b><strong>{money(amount, price.currency)}</strong><small>{period === 'monthly' ? p.grants.monthly : p.grants.annual} KC included{period === 'monthly' ? ' (valid 90 days)' : ' (valid for the term)'}</small></button> : null })}
        </div>
        <p className="field-help">Paid by card through Paystack. Label accounts get a seat-based discount on the fee and no included KC.</p>
      </section>

      <section className="panel">
        <h2>Convert royalties to KC</h2>
        <p>Use earned royalties to buy KC at the current exchange rate. Whole KC only. You can still cash out instead.</p>
        <label>KC to buy<input type="number" min={1} max={500} value={convertKc} onChange={(e) => setConvertKc(Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1))))} /></label>
        <label className="check-row"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />I confirm this moves royalties into KC. It cannot be undone except by support.</label>
        <button className="button button-outline full" disabled={!confirm || !!busy} onClick={() => void convert()}>{busy === 'convert' ? 'Converting…' : `Convert to ${convertKc} KC`}</button>
      </section>
    </div>

    <section className="panel">
      <h2>History</h2>
      {w.ledger.length === 0 ? <p className="muted-copy">No wallet activity yet.</p> : <table className="data-table"><thead><tr><th>Date</th><th>Activity</th><th>KC</th></tr></thead><tbody>{w.ledger.map((l) => <tr key={l.id}><td>{day(l.created_at)}</td><td>{REASON[l.reason] ?? l.reason}{l.memo ? ` · ${l.memo}` : ''}</td><td>{l.delta > 0 ? `+${l.delta}` : l.delta}</td></tr>)}</tbody></table>}
    </section>
  </>
}
