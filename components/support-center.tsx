'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ArrowUpRight, Headphones, MessageCircle, Plus, Send } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'
import { ticketSchema } from '@/lib/api/schemas'

const ticketsSchema = z.object({ items: z.array(ticketSchema) })
const ticketResponse = z.object({ ticket: ticketSchema })
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(value))

export function SupportCenter() {
  const queryClient = useQueryClient()
  const tickets = useQuery({ queryKey: ['tickets'], queryFn: api.tickets })
  const [selected, setSelected] = useState<string | null>(null)
  const [newTicket, setNewTicket] = useState(false)
  const [subject, setSubject] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const active = tickets.data?.items.find((ticket) => ticket.id === selected) ?? null

  async function submit() {
    if (!draft.trim() || sending) return
    setSending(true)
    try {
      if (newTicket) {
        if (!subject.trim()) { toast.error('Add a subject so our team knows what this is about.'); return }
        const { ticket } = await api.post('/api/support/tickets', { subject, message: draft }, ticketResponse)
        setSelected(ticket.id)
        setNewTicket(false)
        setSubject('')
        toast.success('Your conversation is open. We’ll reply here.')
      } else if (active) {
        await api.post(`/api/support/tickets/${active.id}/messages`, { body: draft }, ticketResponse)
        toast.success('Reply sent.')
      } else return
      setDraft('')
      await queryClient.invalidateQueries({ queryKey: ['tickets'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Your message could not be sent.')
    } finally {
      setSending(false)
    }
  }

  if (tickets.isLoading) return <div className="app-loading"><span className="spinner" />Opening your support inbox</div>
  if (tickets.error) return <div className="state-panel" role="alert"><strong>Your inbox isn’t available right now.</strong><button className="button button-outline" onClick={() => void tickets.refetch()}>Try again</button></div>

  return <main className="support-page">
    <header className="support-intro"><div><span className="eyebrow">KALLY CARE · SUPPORT</span><h1 className="font-serif">A real person,<br />on your side.</h1><p>Ask about releases, royalties, or anything else. Your conversation stays in one place.</p></div><div className="support-mark"><Headphones aria-hidden="true" /><span>Here to help</span></div></header>
    <section className="support-inbox" aria-label="Support inbox">
      <aside className="support-list"><div className="support-list-head"><div><span className="eyebrow">YOUR INBOX</span><h2>Conversations</h2></div><button className="button button-red button-small" onClick={() => { setNewTicket(true); setSelected(null); setSubject(''); setDraft('') }}><Plus aria-hidden="true" /> New</button></div>
        <div className="support-threads">{tickets.data!.items.length ? tickets.data!.items.map((ticket) => <button className={`support-thread${selected === ticket.id ? ' is-active' : ''}`} key={ticket.id} onClick={() => { setSelected(ticket.id); setNewTicket(false); setDraft('') }}><span className="support-thread-icon"><MessageCircle aria-hidden="true" /></span><span className="support-thread-copy"><b>{ticket.subject}</b><small>{ticket.messages.at(-1)?.body ?? 'Conversation started'} · {dateLabel(ticket.messages.at(-1)?.created_at ?? '')}</small></span><span className={`support-pill support-pill-${ticket.status}`}>{ticket.status}</span></button>) : <p className="support-empty-list">No conversations yet.<br />Start one whenever you need us.</p>}</div>
      </aside>
      <div className="support-conversation">
        {newTicket ? <><div className="support-conversation-head"><div><span className="eyebrow">NEW CONVERSATION</span><h2>What can we help with?</h2></div></div><div className="support-compose-new"><label htmlFor="support-subject">Subject</label><input id="support-subject" maxLength={150} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="For example, a question about a release" /><p>Share a little context and our team will take it from there.</p></div></> : active ? <><div className="support-conversation-head"><div><span className="eyebrow">SUPPORT THREAD</span><h2>{active.subject}</h2></div><span className={`support-pill support-pill-${active.status}`}>{active.status}</span></div><div className="support-messages" aria-live="polite">{active.messages.map((message) => { const staff = message.author.includes('Kally support'); return <article className={`support-message${staff ? ' from-team' : ''}`} key={message.id}><div className="support-message-meta"><b>{staff ? 'Kally support' : 'You'}</b><time dateTime={message.created_at}>{dateLabel(message.created_at)}</time></div><p>{message.body}</p></article>})}{active.status === 'closed' && <p className="support-closed">This conversation is closed. Start a new one if you need anything else.</p>}</div></> : <div className="support-welcome"><div className="support-welcome-icon"><MessageCircle aria-hidden="true" /></div><span className="eyebrow">WE’RE LISTENING</span><h2>Your support, in one open conversation.</h2><p>Pick a thread or start a new one. We’ll keep every reply together so nothing gets lost.</p><button className="button button-red" onClick={() => setNewTicket(true)}>Start a conversation <ArrowUpRight aria-hidden="true" /></button></div>}
        {(newTicket || active && active.status !== 'closed') && <form className="support-composer" onSubmit={(event) => { event.preventDefault(); void submit() }}><label className="sr-only" htmlFor="support-message">Your message</label><textarea id="support-message" rows={3} maxLength={5000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write your message…" /><div><small>We usually respond within one business day.</small><button type="submit" className="button button-red" disabled={sending || !draft.trim() || newTicket && !subject.trim()}>{sending ? 'Sending…' : 'Send message'} <Send aria-hidden="true" /></button></div></form>}
      </div>
    </section>
  </main>
}
