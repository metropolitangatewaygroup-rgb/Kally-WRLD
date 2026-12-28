'use client'

import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { Copy, UsersRound } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'

const referralsSchema = z.object({ code: z.string(), link: z.string().url(), created_at: z.string(), stats: z.object({ signups: z.number().int(), verified: z.number().int(), converted: z.number().int() }) })

export function Referrals() {
  const query = useQuery({ queryKey: ['my-referrals'], queryFn: () => api.get('/api/referrals/me', referralsSchema) })
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success('Referral link copied.') }
    catch { toast.error('Clipboard access is unavailable. Select and copy the link instead.') }
  }

  if (query.isLoading) return <div className="app-loading" role="status">Loading your referral details…</div>
  if (query.error) return <div className="state-panel" role="alert"><strong>Your referral details are unavailable.</strong><button className="button button-outline" onClick={() => void query.refetch()}>Try again</button></div>
  const referral = query.data!
  return <>
    <header className="page-header"><div><span className="eyebrow">GROW WITH KALLY</span><h1>Referrals</h1><p>Share your personal link with artists, labels, and teams. We’ll track verified signups and first successful payments.</p></div></header>
    <div className="content-grid">
      <section className="panel">
        <div className="panel-heading"><div><h2>Your referral link</h2><p>Attribution is recorded when a new account verifies its email.</p></div><UsersRound aria-hidden="true" /></div>
        <label htmlFor="referral-code">Your code</label>
        <div className="simple-row"><code id="referral-code">{referral.code}</code><button className="button button-outline button-small" onClick={() => void copy(referral.code)}><Copy aria-hidden="true" /> Copy code</button></div>
        <label htmlFor="referral-link">Share this link</label>
        <div className="simple-row"><input id="referral-link" readOnly value={referral.link} aria-label="Personal referral link" /><button className="button button-red button-small" onClick={() => void copy(referral.link)}><Copy aria-hidden="true" /> Copy link</button></div>
        <p className="muted-copy">Referral credits or commissions are not enabled; these numbers are attribution reporting only.</p>
      </section>
      <section className="panel">
        <h2>Referral activity</h2>
        <div className="content-grid referral-stats">
          <div><strong>{referral.stats.signups}</strong><span>Signups</span></div>
          <div><strong>{referral.stats.verified}</strong><span>Verified</span></div>
          <div><strong>{referral.stats.converted}</strong><span>Paid conversions</span></div>
        </div>
      </section>
    </div>
  </>
}
