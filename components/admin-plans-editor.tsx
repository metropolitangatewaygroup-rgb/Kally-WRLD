'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, LoaderCircle, RotateCcw, Save } from 'lucide-react'
import { z } from 'zod'
import { toast } from 'sonner'
import { api, formatMoney } from '@/lib/api/client'
import { planSchema, type Plan } from '@/lib/api/schemas'

type PlanDraft = {
  name: string
  priceKobo: string
  entitlements: string
  popular: boolean
  active: boolean
}

const plansResponse = z.object({ items: z.array(planSchema) })
const toDraft = (plan: Plan): PlanDraft => ({
  name: plan.name,
  priceKobo: String(plan.price_kobo),
  entitlements: JSON.stringify(plan.entitlements, null, 2),
  popular: plan.popular,
  active: plan.active,
})

export function AdminPlansEditor() {
  const query = useQuery({ queryKey: ['admin-plans'], queryFn: () => api.get('/api/admin/plans', plansResponse) })
  const queryClient = useQueryClient()

  if (query.isLoading) return <div className="skeleton-stack" aria-label="Loading plans"><span /><span /><span /></div>
  if (query.error) return <div className="state-panel"><strong>We couldn&apos;t load the plans.</strong><span>Try again. No pricing changes were made.</span><button className="button button-outline" onClick={() => void query.refetch()}>Retry</button></div>

  return <>
    <div className="admin-plans-intro">
      <div><span className="eyebrow">V1 CATALOGUE</span><h2>Release plans and membership</h2><p>Set customer-facing names, kobo prices, included features, and which plans are highlighted or available.</p></div>
      <div className="admin-plans-count"><b>{query.data!.items.length}</b><span>plans configured</span></div>
    </div>
    <div className="admin-plans-list">
      {query.data!.items.map((plan) => <PlanEditorRow key={plan.id} plan={plan} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['plans'] })} />)}
    </div>
  </>
}

function PlanEditorRow({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const [draft, setDraft] = useState(() => toDraft(plan))
  const [baseline, setBaseline] = useState(() => toDraft(plan))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const queryClient = useQueryClient()
  const isDirty = draft.name !== baseline.name || draft.priceKobo !== baseline.priceKobo || draft.entitlements !== baseline.entitlements || draft.popular !== baseline.popular || draft.active !== baseline.active
  const price = Number(draft.priceKobo)

  function update<K extends keyof PlanDraft>(key: K, value: PlanDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
    setError('')
  }

  function reset() {
    setDraft(baseline)
    setError('')
  }

  async function save() {
    const name = draft.name.trim()
    if (!name || name.length > 60) return setError('Enter a plan name between 1 and 60 characters.')
    if (!/^\d+$/.test(draft.priceKobo) || !Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000) return setError('Enter a whole-kobo price from 0 to 1,000,000,000.')
    let entitlements: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(draft.entitlements)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected an object')
      entitlements = parsed as Record<string, unknown>
    } catch {
      return setError('Entitlements must be valid JSON in an object, for example {"release_type":"single"}.')
    }

    setSaving(true)
    setError('')
    try {
      await api.put('/api/admin/plans', { id: plan.id, name, price_kobo: price, entitlements, popular: draft.popular, active: draft.active }, plansResponse)
      const saved = { ...draft, name, priceKobo: String(price), entitlements: JSON.stringify(entitlements, null, 2) }
      setDraft(saved)
      setBaseline(saved)
      await queryClient.invalidateQueries({ queryKey: ['admin-plans'] })
      onSaved()
      toast.success(`${name} plan saved.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this plan. Try again.')
    } finally {
      setSaving(false)
    }
  }


  return <article className={`admin-plan-card${plan.popular ? ' admin-plan-card-featured' : ''}`}>
    <div className="admin-plan-heading"><div className="admin-plan-title"><Banknote aria-hidden="true" /><div><h3>{plan.name}</h3><span className="admin-plan-id">Plan ID · {plan.id}</span></div></div><span className={`status status-${draft.active ? 'green' : 'neutral'}`}><span />{draft.active ? 'Available' : 'Hidden'}</span></div>
    <div className="admin-plan-fields">
      <label>Customer-facing name<input aria-label={`${plan.name} plan name`} maxLength={60} value={draft.name} onChange={(event) => update('name', event.target.value)} /></label>
      <label>Price in kobo<input aria-label={`${plan.name} price in kobo`} type="number" min="0" max="1000000000" step="1" inputMode="numeric" value={draft.priceKobo} onChange={(event) => update('priceKobo', event.target.value)} /><small>{/^\d+$/.test(draft.priceKobo) ? formatMoney(price, 'NGN') : 'Enter a whole number of kobo'}</small></label>
    </div>
    <label className="admin-entitlements-label">Entitlements <small>Valid JSON object stored with this plan and used by release and membership flows.</small><textarea aria-label={`${plan.name} entitlements JSON`} spellCheck={false} value={draft.entitlements} onChange={(event) => update('entitlements', event.target.value)} /></label>
    <div className="admin-plan-options">
      <label className="admin-plan-toggle"><input type="checkbox" checked={draft.popular} onChange={(event) => update('popular', event.target.checked)} /><span><b>Featured plan</b><small>Show “Most popular” on public pricing.</small></span></label>
      <label className="admin-plan-toggle"><input type="checkbox" checked={draft.active} onChange={(event) => update('active', event.target.checked)} /><span><b>Available for purchase</b><small>Inactive plans are hidden from new checkouts.</small></span></label>
    </div>
    {error && <p className="admin-plan-error" role="alert">{error}</p>}
    <div className="admin-plan-actions"><span className="admin-plan-save-state" aria-live="polite">{isDirty ? 'Unsaved changes' : 'All changes saved'}</span><button type="button" className="button button-outline" onClick={reset} disabled={!isDirty || saving}><RotateCcw aria-hidden="true" /> Reset</button><button type="button" className="button button-red" onClick={() => void save()} disabled={!isDirty || saving}>{saving ? <LoaderCircle aria-hidden="true" className="admin-plan-spinner" /> : isDirty ? <Save aria-hidden="true" /> : <Check aria-hidden="true" />}{saving ? 'Saving…' : 'Save plan'}</button></div>
  </article>
}
