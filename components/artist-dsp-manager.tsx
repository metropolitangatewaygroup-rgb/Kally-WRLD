'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, ExternalLink, LoaderCircle, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { api } from '@/lib/api/client'
import { artistDspProfileSchema } from '@/lib/api/schemas'

export const DSP_PROVIDERS = [
  { id: 'spotify', name: 'Spotify', domain: 'open.spotify.com', search: (q: string) => `https://open.spotify.com/search/${encodeURIComponent(q)}/artists` },
  { id: 'apple_music', name: 'Apple Music', domain: 'music.apple.com', search: (q: string) => `https://music.apple.com/us/search?term=${encodeURIComponent(q)}` },
  { id: 'youtube_music', name: 'YouTube Music', domain: 'music.youtube.com', search: (q: string) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}` },
  { id: 'deezer', name: 'Deezer', domain: 'deezer.com', search: (q: string) => `https://www.deezer.com/search/artist/${encodeURIComponent(q)}` },
  { id: 'tidal', name: 'Tidal', domain: 'tidal.com', search: (q: string) => `https://tidal.com/search?q=${encodeURIComponent(q)}` },
  { id: 'amazon_music', name: 'Amazon Music', domain: 'music.amazon.com', search: (q: string) => `https://music.amazon.com/search/${encodeURIComponent(q)}` },
  { id: 'boomplay', name: 'Boomplay', domain: 'boomplay.com', search: (q: string) => `https://www.boomplay.com/search/default?q=${encodeURIComponent(q)}` },
  { id: 'audiomack', name: 'Audiomack', domain: 'audiomack.com', search: (q: string) => `https://audiomack.com/search?q=${encodeURIComponent(q)}` },
  { id: 'shazam', name: 'Shazam', domain: 'shazam.com', search: (q: string) => `https://www.shazam.com/search/${encodeURIComponent(q)}` },
] as const

const profilesResponseSchema = z.object({ items: z.array(artistDspProfileSchema) })
const profileResponseSchema = z.object({ profile: artistDspProfileSchema })
type ProviderId = (typeof DSP_PROVIDERS)[number]['id']

export function ArtistDspManager({ artistId, artistName }: { artistId: string; artistName: string }) {
  const queryClient = useQueryClient()
  const [provider, setProvider] = useState<ProviderId>('spotify')
  const [profileUrl, setProfileUrl] = useState('')
  const [profileName, setProfileName] = useState(artistName)
  const [searchName, setSearchName] = useState(artistName)
  const [saving, setSaving] = useState(false)
  const queryKey = ['artist-dsp-profiles', artistId]
  const profiles = useQuery({
    queryKey,
    queryFn: () => api.get(`/api/artist-dsp-profiles?artist_id=${encodeURIComponent(artistId)}`, profilesResponseSchema),
  })
  const currentProfile = profiles.data?.items.find((item) => item.provider === provider)

  useEffect(() => {
    setProfileUrl(currentProfile?.profile_url ?? '')
    setProfileName(currentProfile?.profile_name ?? artistName)
  }, [currentProfile?.id, currentProfile?.profile_url, currentProfile?.profile_name, artistName, provider])

  const selectedProvider = DSP_PROVIDERS.find((item) => item.id === provider)!
  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await api.put('/api/artist-dsp-profiles', { artist_id: artistId, provider, profile_url: profileUrl, profile_name: profileName }, profileResponseSchema)
      await queryClient.invalidateQueries({ queryKey })
      toast.success(`${selectedProvider.name} profile saved for ${artistName}.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this artist profile.')
    } finally {
      setSaving(false)
    }
  }

  async function removeProfile(id: string, providerName: string) {
    try {
      await api.delete(`/api/artist-dsp-profiles/${id}`, z.object({ ok: z.boolean() }))
      await queryClient.invalidateQueries({ queryKey })
      toast.success(`${providerName} profile removed.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove this profile.')
    }
  }

  return <section className="dsp-manager" aria-label={`Music platform profiles for ${artistName}`}>
    <div className="dsp-heading"><div><span className="eyebrow">ARTIST MATCHING</span><h3>Artist platform profiles</h3><p>Confirm the correct artist page before this artist&apos;s music is sent to stores.</p></div><span className="dsp-count">{profiles.data?.items.length ?? 0} / {DSP_PROVIDERS.length} linked</span></div>
    {profiles.isLoading ? <div className="dsp-loading" role="status"><LoaderCircle aria-hidden="true" /> Loading platform profiles…</div> : profiles.error ? <div className="empty-inline" role="alert">Profiles could not be loaded. <button className="quiet-button" onClick={() => void profiles.refetch()}>Try again</button></div> : <>
      {profiles.data!.items.length > 0 ? <div className="dsp-linked-list">{profiles.data!.items.map((item) => {
        const itemProvider = DSP_PROVIDERS.find((entry) => entry.id === item.provider)
        return <div className="dsp-linked-row" key={item.id}><div className="dsp-platform-mark" aria-hidden="true">{itemProvider?.name.slice(0, 1) ?? 'M'}</div><div className="dsp-linked-copy"><b>{itemProvider?.name ?? item.provider}</b><span>{item.profile_name}</span><a href={item.profile_url} target="_blank" rel="noreferrer">Open verified profile <ExternalLink aria-hidden="true" /></a></div><button className="quiet-button dsp-remove" type="button" aria-label={`Remove ${itemProvider?.name ?? item.provider} profile`} onClick={() => void removeProfile(item.id, itemProvider?.name ?? item.provider)}><Trash2 aria-hidden="true" /></button></div>
      })}</div> : <div className="dsp-empty">No platform profiles linked yet. Add each verified artist page here to reduce delivery mix-ups.</div>}
      <form className="dsp-form" onSubmit={(event) => void saveProfile(event)}>
        <div className="dsp-form-title"><b>{currentProfile ? 'Update a platform profile' : 'Attach a platform profile'}</b><span>One artist profile per platform</span></div>
        <div className="dsp-fields">
          <label>Platform<select value={provider} onChange={(event) => setProvider(event.target.value as ProviderId)}>{DSP_PROVIDERS.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label>Artist page name<input value={profileName} onChange={(event) => setProfileName(event.target.value)} maxLength={160} required /></label>
          <label className="dsp-url-field">Verified profile URL<input type="url" value={profileUrl} onChange={(event) => setProfileUrl(event.target.value)} placeholder={`https://${selectedProvider.domain}/…`} maxLength={500} required /></label>
        </div>
        <div className="dsp-form-actions"><a className="button button-outline" href={selectedProvider.search(searchName.trim() || artistName)} target="_blank" rel="noreferrer"><Search aria-hidden="true" /> Search {selectedProvider.name} <ArrowUpRight aria-hidden="true" /></a><label className="dsp-search-name">Search as<input value={searchName} onChange={(event) => setSearchName(event.target.value)} maxLength={160} /></label><button className="button button-red" type="submit" disabled={saving || !profileUrl.trim() || !profileName.trim()}>{saving ? 'Saving…' : currentProfile ? 'Update profile' : 'Attach profile'}</button></div>
      </form>
    </>}
  </section>
}
