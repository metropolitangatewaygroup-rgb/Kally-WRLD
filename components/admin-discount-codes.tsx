'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Copy, TicketPercent } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'

const discountSchema = z.object({ id: z.string().uuid(), code: z.string(), percent_off: z.number().int(), created_at: z.string(), redeemed_at: z.string().nullable(), disabled_at: z.string().nullable(), status: z.enum(['available', 'reserved', 'redeemed', 'disabled']), created_by: z.string().optional() })
const discountsSchema = z.object({ items: z.array(discountSchema) })
const createdSchema = z.object({ discount: discountSchema })

export function AdminDiscountCodes() {
  const queryClient = useQueryClient()
  const discounts = useQuery({ queryKey: ['discount-codes'], queryFn: () => api.get('/api/admin/discount-codes', discountsSchema) })
  const [percent, setPercent] = useState('10')
  const [creating, setCreating] = useState(false)
  const [latestCode, setLatestCode] = useState('')

  async function createCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    try {
      const result = await api.post('/api/admin/discount-codes', { percent_off: Number(percent) }, createdSchema)
      setLatestCode(result.discount.code)
      await queryClient.invalidateQueries({ queryKey: ['discount-codes'] })
      toast.success('Single-use code created. Copy it before leaving this page.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this code.')
    } finally {
      setCreating(false)
    }
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success('Copied to clipboard.') }
    catch { toast.error('Clipboard access is unavailable. Select and copy the code instead.') }
  }

  async function disable(id: string) {
    try {
      await api.post(`/api/admin/discount-codes/${id}/disable`, {}, z.object({ ok: z.boolean() }))
      await queryClient.invalidateQueries({ queryKey: ['discount-codes'] })
      toast.success('Discount code disabled.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not disable this code.')
    }
  }

  return <>
    <header className="page-header"><div><span className="eyebrow">ADMIN · CHECKOUT</span><h1>Discount codes</h1><p>Create a single-use code. The code is reserved during checkout and redeemed only after Paystack confirms payment.</p></div></header>
    <div className="content-grid">
      <section className="panel">
        <h2>Generate a code</h2>
        <p className="muted-copy">Only administrators can create codes. Each is formatted KALLY- followed by six digits and can discount one successful checkout.</p>
        <form className="form-stack" onSubmit={createCode}>
          <label htmlFor="discount-percent">Percent off
            <select id="discount-percent" value={percent} onChange={(event) => setPercent(event.target.value)}>
              {[5, 10, 15, 20, 25, 30, 40, 50, 75, 90].map((value) => <option value={value} key={value}>{value}%</option>)}
            </select>
          </label>
          <button className="button button-red" disabled={creating}>{creating ? 'Generating…' : 'Generate one-time code'} <TicketPercent aria-hidden="true" /></button>
        </form>
        {latestCode && <div className="inline-success" role="status"><strong>{latestCode}</strong><button className="button button-outline button-small" onClick={() => void copy(latestCode)}><Copy aria-hidden="true" /> Copy</button></div>}
      </section>
      <section className="panel">
        <h2>Code ledger</h2>
        {discounts.isLoading ? <p role="status">Loading codes…</p> : discounts.error ? <div role="alert" className="inline-error">Could not load discount codes. <button className="quiet-button" onClick={() => void discounts.refetch()}>Retry</button></div> : discounts.data!.items.length ? <div className="table-rows">{discounts.data!.items.map((item) => <div className="simple-row" key={item.id}><code>{item.code}</code><b>{item.percent_off}% off</b><span className={`status status-${item.status === 'redeemed' ? 'green' : item.status === 'disabled' ? 'red' : item.status === 'reserved' ? 'amber' : 'outline'}`}><span />{item.status}</span>{item.status === 'available' && <button className="button button-outline button-small" onClick={() => void disable(item.id)}>Disable</button>}</div>)}</div> : <p className="muted-copy">No discount codes have been generated.</p>}
      </section>
    </div>
  </>
}
