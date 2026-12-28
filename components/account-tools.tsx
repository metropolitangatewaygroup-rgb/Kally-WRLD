'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ArrowDownToLine, FileText, LoaderCircle, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'

const contractsSchema = z.object({ items: z.array(z.object({ id: z.string(), filename: z.string(), size: z.number(), status: z.string(), created_at: z.string(), download_url: z.string().nullable() })) })
const preferenceSchema = z.object({ subscribed: z.boolean(), consented_at: z.string().nullable().optional(), unsubscribed_at: z.string().nullable().optional() })

export function ContractDocuments() {
  const queryClient = useQueryClient()
  const [uploading, setUploading] = useState(false)
  const query = useQuery({ queryKey: ['contracts'], queryFn: () => api.get('/api/contracts', contractsSchema) })
  async function upload(file?: File) {
    if (!file) return
    if (file.type !== 'application/pdf' || file.size < 1 || file.size > 20 * 1024 * 1024) {
      toast.error('Choose a PDF contract under 20 MB.')
      return
    }
    setUploading(true)
    try {
      const upload = await api.post('/api/contracts/presign', { filename: file.name, size: file.size, contentType: file.type }, z.object({ id: z.string(), url: z.string().url() }))
      const response = await fetch(upload.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: file })
      if (!response.ok) throw new Error('The PDF could not be uploaded. Please try again.')
      await api.post(`/api/contracts/${upload.id}/complete`, {}, z.object({ document: z.unknown() }))
      await queryClient.invalidateQueries({ queryKey: ['contracts'] })
      toast.success('Contract uploaded securely.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not upload this contract.')
    } finally {
      setUploading(false)
    }
  }
  return <section className="panel">
    <h2>Contract documents</h2>
    <p className="muted-copy">Store private PDF agreements in your Kally workspace. Files are only accessible to you and authorized Kally staff.</p>
    <label className="button button-outline" aria-disabled={uploading}>
      {uploading ? <LoaderCircle aria-hidden="true" /> : <Upload aria-hidden="true" />} {uploading ? 'Uploading…' : 'Upload a PDF'}
      <input aria-label="Upload a contract PDF" type="file" accept="application/pdf,.pdf" disabled={uploading} onChange={(event) => { void upload(event.target.files?.[0]); event.currentTarget.value = '' }} hidden />
    </label>
    {query.isLoading ? <p role="status">Loading documents…</p> : query.error ? <div role="alert" className="inline-error">Could not load your contract documents. <button className="quiet-button" onClick={() => void query.refetch()}>Retry</button></div> : query.data!.items.length ? <div className="table-rows">{query.data!.items.map((document) => <div className="simple-row" key={document.id}><FileText aria-hidden="true" /><div><b>{document.filename}</b><small>{(document.size / 1024 / 1024).toFixed(1)} MB · {new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(new Date(document.created_at))}</small></div>{document.download_url && <a className="button button-outline button-small" href={document.download_url} target="_blank" rel="noreferrer"><ArrowDownToLine aria-hidden="true" /> Download</a>}<button aria-label={`Delete ${document.filename}`} className="quiet-button" onClick={async () => { if (!window.confirm(`Delete ${document.filename}?`)) return; try { await api.delete(`/api/contracts/${document.id}`, z.object({ ok: z.boolean() })); await queryClient.invalidateQueries({ queryKey: ['contracts'] }); toast.success('Contract deleted.') } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not delete this contract.') } }}><Trash2 aria-hidden="true" /></button></div>)}</div> : <p className="muted-copy">No contracts uploaded yet.</p>}
  </section>
}

export function MarketingPreferences() {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['marketing-preferences'], queryFn: () => api.get('/api/marketing/preferences', preferenceSchema) })
  const [saving, setSaving] = useState(false)
  async function setSubscribed(subscribed: boolean) {
    setSaving(true)
    try {
      await api.put('/api/marketing/preferences', { subscribed }, preferenceSchema)
      await queryClient.invalidateQueries({ queryKey: ['marketing-preferences'] })
      toast.success(subscribed ? 'You are subscribed to Kally updates.' : 'You have been unsubscribed.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update email preferences.')
    } finally {
      setSaving(false)
    }
  }
  return <section className="panel">
    <h2>Email preferences</h2>
    <p className="muted-copy">Choose whether you receive product news and artist updates. Essential account and support messages are unaffected.</p>
    {query.isLoading ? <p role="status">Loading preferences…</p> : query.error ? <div role="alert" className="inline-error">Could not load email preferences. <button className="quiet-button" onClick={() => void query.refetch()}>Retry</button></div> : <div className="simple-row"><span>{query.data!.subscribed ? 'Marketing emails are on' : 'Marketing emails are off'}</span><button className={`button ${query.data!.subscribed ? 'button-outline' : 'button-red'}`} disabled={saving} onClick={() => void setSubscribed(!query.data!.subscribed)}>{saving ? 'Saving…' : query.data!.subscribed ? 'Unsubscribe' : 'Subscribe'}</button></div>}
  </section>
}
