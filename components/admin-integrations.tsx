'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Link2, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { api } from '@/lib/api/client'

const integrationSchema = z.object({
  id: z.string(), provider_key: z.string(), display_name: z.string(), environment: z.enum(['sandbox', 'production']),
  status: z.string(), enabled: z.boolean(), has_credentials: z.boolean(), credential_fields: z.array(z.string()),
  settings: z.record(z.string(), z.unknown()), last_checked_at: z.string().nullable(), last_error_code: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(),
})
const listSchema = z.object({ items: z.array(integrationSchema) })
const oneSchema = z.object({ integration: integrationSchema })
type Integration = z.infer<typeof integrationSchema>
const deliverySchema = z.object({ release_id: z.string(), title: z.string(), artist: z.string(), state: z.enum(['queued', 'processing', 'submitted', 'failed', 'unknown']), error_code: z.string().nullable(), updated_at: z.string() })
const deliveryListSchema = z.object({ items: z.array(deliverySchema) })
type Draft = { provider_key: string; display_name: string; environment: 'sandbox' | 'production'; credentials: string; settings: string }
const emptyDraft: Draft = { provider_key: '', display_name: '', environment: 'sandbox', credentials: '', settings: '{}' }

function statusTone(status: string) {
  if (status === 'connected' || status === 'submitted') return 'green'
  if (status === 'pending' || status === 'degraded' || status === 'queued' || status === 'processing' || status === 'unknown') return 'amber'
  if (status === 'error' || status === 'revoked' || status === 'failed') return 'red'
  return 'neutral'
}

export function AdminIntegrations() {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const integrations = useQuery({ queryKey: ['admin-integrations'], queryFn: () => api.get('/api/admin/integrations', listSchema) })
  const deliveries = useQuery({ queryKey: ['once-deliveries'], queryFn: () => api.get('/api/admin/integrations/once/deliveries', deliveryListSchema) })

  async function retryDelivery(releaseId: string) {
    try {
      const result = await api.post(`/api/admin/integrations/once/deliveries/${releaseId}/retry`, {}, z.object({ delivery: z.object({ state: z.string() }) }))
      await queryClient.invalidateQueries({ queryKey: ['once-deliveries'] })
      toast.success(`ONCE retry finished: ${result.delivery.state.replaceAll('_', ' ')}.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not retry this ONCE submission.')
    }
  }

  function resetForm() {
    setEditingId(null)
    setDraft(emptyDraft)
  }

  function startOnceSetup() {
    setEditingId(null)
    setDraft({ provider_key: 'once_app', display_name: 'ONCE', environment: 'production', credentials: '', settings: '{}' })
  }

  function editIntegration(item: Integration) {
    setEditingId(item.id)
    setDraft({ provider_key: item.provider_key, display_name: item.display_name, environment: item.environment, credentials: '', settings: JSON.stringify(item.settings, null, 2) })
  }

  async function saveIntegration(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    try {
      let credentials: Record<string, string> | undefined
      let settings: Record<string, unknown>
      if (draft.provider_key === 'once_app') {
        if (draft.credentials.trim()) credentials = { api_key: draft.credentials.trim() }
        else if (!editingId) throw new Error('Enter your ONCE.app API key before adding the integration.')
      } else if (draft.credentials.trim()) {
        const parsed = JSON.parse(draft.credentials)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.values(parsed).some((value) => typeof value !== 'string')) throw new Error('Credentials must be a JSON object containing string values.')
        credentials = parsed as Record<string, string>
      }
      const parsedSettings = JSON.parse(draft.settings)
      if (!parsedSettings || typeof parsedSettings !== 'object' || Array.isArray(parsedSettings)) throw new Error('Settings must be a JSON object.')
      settings = parsedSettings as Record<string, unknown>
      const input = { provider_key: draft.provider_key, display_name: draft.display_name, environment: draft.environment, credentials, settings }
      if (editingId) await api.put(`/api/admin/integrations/${editingId}`, input, oneSchema)
      else await api.post('/api/admin/integrations', input, oneSchema)
      await queryClient.invalidateQueries({ queryKey: ['admin-integrations'] })
      toast.success(editingId ? 'Integration settings saved.' : 'Integration added.')
      resetForm()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this integration.')
    } finally {
      setBusy(false)
    }
  }

  async function changeEnabled(item: Integration) {
    try {
      await api.patch(`/api/admin/integrations/${item.id}/enabled`, { enabled: !item.enabled }, oneSchema)
      await queryClient.invalidateQueries({ queryKey: ['admin-integrations'] })
      toast.success(item.enabled ? 'Integration disabled.' : 'Integration queued as pending.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this integration.')
    }
  }

  async function disconnect(item: Integration) {
    if (!window.confirm(`Disconnect ${item.display_name}? Stored credentials will be removed.`)) return
    try {
      await api.post(`/api/admin/integrations/${item.id}/disconnect`, {}, oneSchema)
      await queryClient.invalidateQueries({ queryKey: ['admin-integrations'] })
      if (editingId === item.id) resetForm()
      toast.success('Integration disconnected and stored credentials removed.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not disconnect this integration.')
    }
  }

  return <>
    <header className="page-header">
      <div><span className="eyebrow">ADMIN · CONNECTORS</span><h1 className="font-serif">Integrations</h1><p>Manage provider configuration and encrypted credentials in Neon.</p></div>
      <button className="button button-outline" type="button" onClick={() => void integrations.refetch()} disabled={integrations.isFetching}><RefreshCw aria-hidden="true" /> Refresh</button>
    </header>
    <div className="integration-layout">
      <section className="panel integration-list" aria-labelledby="integration-list-title">
        <div className="panel-heading"><div><h2 id="integration-list-title">Provider registry</h2><p>{integrations.data?.items.length ?? 0} configured</p></div><Link2 aria-hidden="true" /></div>
        {integrations.isLoading ? <div className="integration-loading" role="status"><LoaderCircle aria-hidden="true" /> Loading integrations…</div> : integrations.error ? <div className="empty-inline" role="alert">Integrations could not be loaded. <button className="quiet-button" onClick={() => void integrations.refetch()}>Try again</button></div> : integrations.data!.items.length === 0 ? <div className="integration-empty"><Link2 aria-hidden="true" /><b>No integrations configured</b><span>Add a provider on the right to begin managing its environment-specific settings.</span></div> : <div className="integration-records">{integrations.data!.items.map((item) => <article className={`integration-record${editingId === item.id ? ' is-selected' : ''}`} key={item.id}>
          <div className="integration-record-top"><span className="integration-mark" aria-hidden="true">{item.display_name.slice(0, 1).toUpperCase()}</span><div className="integration-record-title"><b>{item.display_name}</b><small>{item.provider_key} · {item.environment}</small></div><span className={`status status-${statusTone(item.status)}`}><span />{item.status.replaceAll('_', ' ')}</span></div>
          <div className="integration-record-meta"><span><KeyRound aria-hidden="true" />{item.has_credentials ? `Credentials stored${item.credential_fields.length ? ` · ${item.credential_fields.join(', ')}` : ''}` : 'No credentials saved'}</span><span><ShieldCheck aria-hidden="true" />{item.enabled ? 'Enabled' : 'Disabled'}</span></div>
          <p className="integration-record-note">{item.last_checked_at ? `Last checked ${new Date(item.last_checked_at).toLocaleString()}` : 'Provider connectivity has not been verified.'}{item.last_error_code ? ` · ${item.last_error_code}` : ''}</p>
          <div className="integration-record-actions"><button className="button button-outline button-small" type="button" onClick={() => editIntegration(item)}>Configure</button><button className="button button-outline button-small" type="button" onClick={() => void changeEnabled(item)} disabled={!item.has_credentials}>{item.enabled ? 'Disable' : 'Enable'}</button><button className="quiet-button" type="button" onClick={() => void disconnect(item)} disabled={!item.has_credentials} aria-label={`Disconnect ${item.display_name}`}><Trash2 aria-hidden="true" /> Disconnect</button></div>
        </article>)}</div>}
      </section>
      <section className="panel integration-editor" aria-labelledby="integration-editor-title">
        <div className="panel-heading"><div><h2 id="integration-editor-title">{editingId ? 'Configure provider' : 'Add a provider'}</h2><p>Secrets are encrypted before they are stored.</p></div>{!editingId && <button className="button button-outline button-small" type="button" onClick={startOnceSetup}><Plus aria-hidden="true" /> Set up ONCE.app</button>}</div>
        <form className="form-stack" onSubmit={(event) => void saveIntegration(event)}>
          <div className="form-grid"><label htmlFor="integration-provider-key">Provider key<input id="integration-provider-key" value={draft.provider_key} onChange={(event) => setDraft({ ...draft, provider_key: event.target.value.toLowerCase() })} pattern="[a-z][a-z0-9_-]{1,63}" maxLength={64} placeholder="apple_music" required disabled={Boolean(editingId)} /><small>Stable identifier; cannot be changed after creation.</small></label><label htmlFor="integration-display-name">Display name<input id="integration-display-name" value={draft.display_name} onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} maxLength={120} required placeholder="Apple Music" /></label><label htmlFor="integration-environment">Environment<select id="integration-environment" value={draft.environment} onChange={(event) => setDraft({ ...draft, environment: event.target.value as Draft['environment'] })}><option value="sandbox">Sandbox</option><option value="production">Production</option></select></label></div>
          {draft.provider_key === 'once_app' ? <label htmlFor="integration-credentials">ONCE.app API key<input id="integration-credentials" type="password" value={draft.credentials} onChange={(event) => setDraft({ ...draft, credentials: event.target.value })} autoComplete="new-password" spellCheck={false} placeholder="once_pat_…" required={!editingId} /><small>{editingId ? 'Leave blank to keep the saved key, or enter a replacement. The existing key is never shown.' : 'Paste your ONCE.app personal access token. It is encrypted before storage.'}</small></label> : <label htmlFor="integration-credentials">Credentials JSON<textarea id="integration-credentials" value={draft.credentials} onChange={(event) => setDraft({ ...draft, credentials: event.target.value })} rows={5} autoComplete="off" spellCheck={false} placeholder={editingId ? '{\n  "api_key": "replace with a new value"\n}' : '{\n  "api_key": "…"\n}'} /><small>{editingId ? 'Leave blank to keep the existing secret. Values are never returned to this page.' : 'Enter authorized provider credentials only. The browser does not retain them after saving.'}</small></label>}
          <label htmlFor="integration-settings">Non-secret settings JSON<textarea id="integration-settings" value={draft.settings} onChange={(event) => setDraft({ ...draft, settings: event.target.value })} rows={5} spellCheck={false} required /><small>Do not put credentials or tokens in this field.</small></label>
          <div className="integration-security-note"><ShieldCheck aria-hidden="true" /><span>Secrets are encrypted with AES-256-GCM and never returned to this page. For ONCE.app, choose <b>Set up ONCE.app</b> to prefill the provider and production environment, then paste your <code>once_pat_</code> personal access token above. Saving stores it as the backend&apos;s <code>api_key</code> credential. When enabled, staff approval triggers automatic delivery, and ONCE may consume account credits. Disable ONCE to stop future submissions.</span></div>
          <div className="integration-form-actions"><button className="button button-red" type="submit" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save configuration' : 'Add integration'}</button>{editingId && <button className="button button-outline" type="button" onClick={resetForm} disabled={busy}>Cancel</button>}</div>
        </form>
      </section>
    </div>
    <section className="panel integration-list" aria-labelledby="once-deliveries-title">
      <div className="panel-heading"><div><h2 id="once-deliveries-title">ONCE release deliveries</h2><p>Recent submissions and retry-safe failures</p></div><RefreshCw aria-hidden="true" /></div>
      {deliveries.isLoading ? <div className="integration-loading" role="status"><LoaderCircle aria-hidden="true" /> Loading delivery history…</div> : deliveries.error ? <div className="empty-inline" role="alert">Delivery history could not be loaded. <button className="quiet-button" onClick={() => void deliveries.refetch()}>Try again</button></div> : deliveries.data!.items.length ? <div className="integration-records">{deliveries.data!.items.map((delivery) => <article className="integration-record" key={delivery.release_id}>
        <div className="integration-record-top"><div className="integration-record-title"><b>{delivery.title}</b><small>{delivery.artist} · {new Date(delivery.updated_at).toLocaleString()}</small></div><span className={`status status-${statusTone(delivery.state)}`}><span />{delivery.state.replaceAll('_', ' ')}</span></div>
        <p className="integration-record-note">{delivery.error_code ?? (delivery.state === 'unknown' ? 'The API outcome is uncertain. Do not retry unless you reconcile it in ONCE first.' : 'No delivery error recorded.')}</p>
        {(delivery.state === 'failed' || delivery.state === 'queued') && <button className="button button-outline button-small" type="button" onClick={() => void retryDelivery(delivery.release_id)}>{delivery.state === 'queued' ? 'Send queued submission' : 'Retry failed submission'}</button>}
      </article>)}</div> : <div className="integration-empty"><b>No ONCE deliveries yet</b><span>Approved releases will be recorded here when the ONCE integration is enabled.</span></div>}
    </section>
  </>
}
