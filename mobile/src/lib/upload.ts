// Pick a file, ask Kally for a presigned R2 URL, PUT the bytes, then ask Kally to verify the object. Nothing is trusted client-side.
import * as DocumentPicker from 'expo-document-picker'
import * as FS from 'expo-file-system/legacy'
import { post } from './api'

export type Picked = { uri: string; name: string; size: number; type: string }
const MIME: Record<string, string> = { wav: 'audio/wav', flac: 'audio/flac', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf' }
const mimeOf = (name: string, fallback?: string | null) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? fallback ?? 'application/octet-stream'

export async function pick(kind: 'audio' | 'artwork' | 'pdf'): Promise<Picked | null> {
  const types = kind === 'audio' ? ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/flac', 'audio/x-flac'] : kind === 'artwork' ? ['image/png', 'image/jpeg'] : ['application/pdf']
  const r = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true, multiple: false })
  if (r.canceled || !r.assets?.[0]) return null
  const a = r.assets[0]
  const size = a.size ?? (await FS.getInfoAsync(a.uri) as any).size ?? 0
  return { uri: a.uri, name: a.name, size, type: mimeOf(a.name, a.mimeType) }
}

async function put(url: string, f: Picked) {
  const r = await FS.uploadAsync(url, f.uri, { httpMethod: 'PUT', uploadType: FS.FileSystemUploadType.BINARY_CONTENT, headers: { 'Content-Type': f.type } })
  if (r.status < 200 || r.status >= 300) throw new Error('The upload did not finish. Check your connection and try again.')
}

export async function uploadRelease(kind: 'audio' | 'artwork', f: Picked): Promise<string> {
  const p = await post<{ url: string; fileId: string }>('/api/uploads/presign', { kind, filename: f.name, size: f.size, contentType: f.type })
  await put(p.url, f)
  await post(`/api/uploads/${p.fileId}/complete`)
  return p.fileId
}
export async function uploadContract(f: Picked): Promise<void> {
  const p = await post<{ id: string; url: string }>('/api/contracts/presign', { filename: f.name, size: f.size, contentType: 'application/pdf' })
  await put(p.url, f)
  await post(`/api/contracts/${p.id}/complete`)
}
