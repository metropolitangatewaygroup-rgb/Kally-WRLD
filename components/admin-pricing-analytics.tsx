'use client'

import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { api, formatMoney, getDemoMode } from '@/lib/api/client'

const analyticsSchema = z.object({
  totals: z.object({
    collected_kobo: z.string(),
    successful_payments: z.number(),
    unique_payers: z.number(),
    last_30_days_kobo: z.string(),
    previous_30_days_kobo: z.string(),
  }),
  monthly: z.array(z.object({ month: z.string(), release_kobo: z.string(), membership_kobo: z.string(), payments: z.number() })),
  plans: z.array(z.object({ id: z.string(), name: z.string(), active: z.boolean(), current_price_kobo: z.string(), successful_payments: z.number(), collected_kobo: z.string(), discounts_kobo: z.string() })),
  data_through: z.string(),
})

const ngn = (kobo: string) => formatMoney(Number(kobo), 'NGN')
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-NG', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))

export function AdminPricingAnalytics() {
  const query = useQuery({ queryKey: ['admin-pricing-analytics'], queryFn: () => api.get('/api/admin/pricing-analytics', analyticsSchema) })
  if (query.isLoading) return <div className="skeleton-stack" aria-label="Loading pricing analytics"><span /><span /><span /></div>
  if (query.error) return <div className="state-panel" role="alert"><strong>Pricing analytics could not be loaded.</strong><span>Retry to request the latest payment data.</span><button className="button button-outline" onClick={() => void query.refetch()}>Retry</button></div>

  const data = query.data!
  const maxRevenue = Math.max(1, ...data.monthly.map((row) => Number(row.release_kobo) + Number(row.membership_kobo)))
  const last30 = Number(data.totals.last_30_days_kobo)
  const previous30 = Number(data.totals.previous_30_days_kobo)
  const change = previous30 > 0 ? Math.round(((last30 - previous30) / previous30) * 100) : null

  return <>
    <div className="page-header"><div><div className="eyebrow">ADMIN · PRICING</div><h1 className="font-serif">Pricing analytics</h1><p>Collected charges and sales by plan, based on successful payment records.</p></div></div>
    {getDemoMode() && <p className="pricing-analytics-demo-note" role="note">Demo workspace: figures reflect simulated demo activity, not production collections.</p>}
    <div className="stat-grid">
      <div className="stat-card"><span>Collected · all time</span><strong>{ngn(data.totals.collected_kobo)}</strong><small>Successful payments recorded</small></div>
      <div className="stat-card"><span>Collected · last 30 days</span><strong>{ngn(data.totals.last_30_days_kobo)}</strong><small>{change === null ? 'No prior-period baseline' : `${change >= 0 ? '+' : ''}${change}% vs previous 30 days`}</small></div>
      <div className="stat-card"><span>Successful payments</span><strong>{data.totals.successful_payments.toLocaleString()}</strong><small>{data.totals.unique_payers.toLocaleString()} distinct paying accounts</small></div>
      <div className="stat-card"><span>Current plans</span><strong>{data.plans.filter((plan) => plan.active).length}</strong><small>Catalog entries currently available</small></div>
    </div>
    <section className="pricing-analytics-section">
      <div className="panel-heading"><div><h2>Collections by month</h2><p>Captured payments, split by release and membership.</p></div></div>
      <div className="pricing-analytics-chart" role="img" aria-label="Monthly successful payment collections for the last twelve months">
        {data.monthly.map((row) => {
          const release = Number(row.release_kobo)
          const membership = Number(row.membership_kobo)
          const total = release + membership
          return <div className="pricing-analytics-month" key={row.month} aria-label={`${monthLabel(row.month)}: ${ngn(String(total))}, ${row.payments} successful payments`}>
            <div className="pricing-analytics-bar" title={`${monthLabel(row.month)} · ${ngn(String(total))}`}>
              <span className="pricing-analytics-release" style={{ height: `${Math.max(0, release / maxRevenue * 100)}%` }} />
              <span className="pricing-analytics-membership" style={{ height: `${Math.max(0, membership / maxRevenue * 100)}%` }} />
            </div>
            <span className="pricing-analytics-month-label">{monthLabel(row.month)}</span>
          </div>
        })}
      </div>
      <div className="pricing-analytics-legend"><span><i className="pricing-analytics-release-key" /> Release charges</span><span><i className="pricing-analytics-membership-key" /> Memberships</span><span>Data through {new Date(data.data_through).toLocaleDateString('en-NG', { dateStyle: 'medium' })}</span></div>
    </section>
    <section className="pricing-analytics-section">
      <div className="panel-heading"><div><h2>Plan performance</h2><p>Current listed price alongside the all-time successful sales attached to each plan.</p></div></div>
      <div className="pricing-analytics-table-wrap"><table className="pricing-analytics-table"><thead><tr><th scope="col">Plan</th><th scope="col">Availability</th><th scope="col">Current price</th><th scope="col">Paid orders</th><th scope="col">Collected</th><th scope="col">Discounts</th></tr></thead><tbody>
        {data.plans.map((plan) => <tr key={plan.id}><th scope="row">{plan.name}</th><td>{plan.active ? 'Active' : 'Inactive'}</td><td>{ngn(plan.current_price_kobo)}</td><td>{plan.successful_payments.toLocaleString()}</td><td>{ngn(plan.collected_kobo)}</td><td>{ngn(plan.discounts_kobo)}</td></tr>)}
        {!data.plans.length && <tr><td colSpan={6}>No plan catalog rows found.</td></tr>}
      </tbody></table></div>
    </section>
    <p className="pricing-analytics-footnote">Collections are gross successful charges, not net of refunds or chargebacks. Stream counts and royalty earnings are not included in pricing metrics.</p>
  </>
}
