'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ArrowRight, Mail, Send } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'

const campaignSchema = z.object({ id: z.string(), subject: z.string(), status: z.string(), recipient_count: z.number(), sent_count: z.number(), failed_count: z.number(), created_at: z.string(), sent_at: z.string().nullable().optional() })
const campaignsSchema = z.object({ items: z.array(campaignSchema) })
const campaignResponse = z.object({ campaign: campaignSchema })

export function MarketingCampaigns() {
  const queryClient = useQueryClient()
  const campaigns = useQuery({ queryKey: ['marketing-campaigns'], queryFn: () => api.get('/api/admin/marketing/campaigns', campaignsSchema) })
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  async function createAndSend() {
    if (!subject.trim() || !body.trim()) return
    if (!window.confirm('Send this email to active, verified Kally members who explicitly opted in?')) return
    setBusy(true)
    try {
      const { campaign } = await api.post('/api/admin/marketing/campaigns', { subject, body }, campaignResponse)
      const sent = await api.post(`/api/admin/marketing/campaigns/${campaign.id}/send`, {}, campaignResponse)
      setSubject('')
      setBody('')
      await queryClient.invalidateQueries({ queryKey: ['marketing-campaigns'] })
      toast.success(`Campaign finished: ${sent.campaign.sent_count} sent, ${sent.campaign.failed_count} failed.`)
    } catch (error) {
      await queryClient.invalidateQueries({ queryKey: ['marketing-campaigns'] })
      toast.error(error instanceof Error ? error.message : 'Could not send this campaign.')
    } finally {
      setBusy(false)
    }
  }
  return <>
    <div className="page-header"><div><div className="eyebrow">ADMIN · AUDIENCE</div><h1 className="font-serif">Email studio</h1><p>Reach only members who opted in. Every campaign includes a one-click unsubscribe link.</p></div></div>
    <section className="panel narrow"><h2>Write an update</h2><p className="muted-copy">Campaigns are sent through Resend to active, email-verified subscribers. Limit: 200 opted-in recipients per campaign.</p><div className="form-stack"><label>Subject<input maxLength={160} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="A note from Kally Wrld" /></label><label>Message<textarea maxLength={5000} rows={8} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Share a product update or music industry news…" /></label><button className="button button-red" disabled={busy || !subject.trim() || !body.trim()} onClick={() => void createAndSend()}>{busy ? 'Sending…' : 'Send to opted-in audience'} <Send /></button></div></section>
    <section className="panel"><h2><Mail aria-hidden="true" /> Recent campaigns</h2>{campaigns.isLoading ? <p role="status">Loading campaigns…</p> : campaigns.error ? <div role="alert" className="inline-error">Could not load campaigns. <button className="quiet-button" onClick={() => void campaigns.refetch()}>Retry</button></div> : campaigns.data!.items.length ? <div className="table-rows">{campaigns.data!.items.map((campaign) => <div className="simple-row" key={campaign.id}><div><b>{campaign.subject}</b><small>{new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeZone: 'Africa/Lagos' }).format(new Date(campaign.created_at))} · {campaign.sent_count}/{campaign.recipient_count} sent · {campaign.failed_count} failed</small></div><span className={`status status-${campaign.status === 'sent' ? 'green' : campaign.status === 'partial' ? 'amber' : campaign.status === 'failed' ? 'red' : 'neutral'}`}><span />{campaign.status}</span><ArrowRight aria-hidden="true" /></div>)}</div> : <p className="muted-copy">No campaigns yet.</p>}</section>
  </>
}
