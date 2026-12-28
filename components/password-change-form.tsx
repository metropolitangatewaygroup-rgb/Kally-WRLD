'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api/client'
import { okSchema } from '@/lib/api/schemas'

export function PasswordChangeForm() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    try {
      await api.post('/api/auth/password/change', { current_password: currentPassword, new_password: newPassword }, okSchema)
      setCurrentPassword('')
      setNewPassword('')
      toast.success('Password changed. Other sessions have been signed out.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change your password.')
    } finally { setBusy(false) }
  }

  return <form className="form-stack" onSubmit={submit}>
    <p className="field-help">Changing your password signs out other active sessions.</p>
    <label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} minLength={12} maxLength={128} required /></label>
    <label>New password<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} maxLength={128} required /><small>Use 12 or more characters.</small></label>
    <button className="button button-outline" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Change password'}</button>
  </form>
}
