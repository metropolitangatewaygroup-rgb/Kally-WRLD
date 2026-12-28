import { randomUUID } from 'node:crypto'
import { q, q1 } from '../db'
import { bad, HttpError, mustUuid, notFound, str } from '../http'
import { audit, limit } from '../util'
import { deleteObject, headObject, presign, r2Config, readHead } from '../r2'
import { isStaff } from '../views'
import type { Route } from '../router'

const MAX_BYTES = 20 * 1024 * 1024
const safeName = (value: string) => value.replace(/[\\/]/g, '_').replace(/\.{2,}/g, '_').replace(/[^\w. -]+/g, '_').slice(0, 120)

export const routes: Route[] = [
  ['GET', '/api/contracts', 'user', async ({ user, query }) => {
    const ownerId = isStaff(user!) && query.has('owner_id') ? mustUuid(query.get('owner_id')) : user!.id
    const rows = await q(`SELECT id, owner_id, uploaded_by, object_key, filename, size, status, created_at FROM contract_documents WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100`, [ownerId])
    const cfg = r2Config()
    if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'Private file storage is not configured yet.')
    return { items: rows.map((row) => ({ id: row.id, owner_id: row.owner_id, uploaded_by: row.uploaded_by, filename: row.filename, size: Number(row.size), status: row.status, created_at: row.created_at, download_url: row.status === 'complete' ? presign({ method: 'GET', key: row.object_key, expires: 300, cfg }) : null })) }
  }],
  ['POST', '/api/contracts/presign', 'user', async ({ user, body }) => {
    await limit(`contract-up:${user!.id}`, 20, 3600)
    const cfg = r2Config()
    if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'Private file storage is not configured yet.')
    const filename = safeName(str(body.filename, 255))
    const size = body.size
    if (!filename || !/\.pdf$/i.test(filename) || body.contentType !== 'application/pdf') throw bad('Upload a PDF contract document.', { file: 'invalid_type' })
    if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) throw bad('Contract PDFs must be smaller than 20 MB.', { file: 'invalid_size' })
    const objectKey = `u/${user!.id}/contracts/${randomUUID()}.pdf`
    const document = await q1(`INSERT INTO contract_documents (owner_id, uploaded_by, object_key, filename, size) VALUES ($1,$1,$2,$3,$4) RETURNING id`, [user!.id, objectKey, filename, size])
    return { id: document!.id, url: presign({ method: 'PUT', key: objectKey, contentType: 'application/pdf', expires: 900, cfg }) }
  }],
  ['POST', '/api/contracts/:id/complete', 'user', async ({ user, params }) => {
    const id = mustUuid(params.id)
    const document = await q1(`SELECT * FROM contract_documents WHERE id=$1 AND owner_id=$2`, [id, user!.id])
    if (!document) throw notFound('Contract document not found.')
    if (document.status === 'complete') return { document: { id, status: 'complete' } }
    const cfg = r2Config()
    if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'Private file storage is not configured yet.')
    const head = await headObject(document.object_key, cfg)
    if (!head || head.size !== Number(document.size) || head.type && head.type !== 'application/pdf') {
      if (head) await deleteObject(document.object_key, cfg)
      throw bad('The uploaded PDF could not be verified. Upload it again.', { file: 'invalid_upload' })
    }
    const magic = await readHead(document.object_key, 5, cfg)
    if (!magic?.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      await deleteObject(document.object_key, cfg)
      throw bad('That file is not a valid PDF document.', { file: 'invalid_pdf' })
    }
    const result = await q1(`UPDATE contract_documents SET status='complete' WHERE id=$1 AND owner_id=$2 RETURNING id, owner_id, uploaded_by, filename, size, status, created_at`, [id, user!.id])
    await audit(user!.id, 'contract.uploaded', id, { size: Number(document.size) })
    return { document: result }
  }],
  ['DELETE', '/api/contracts/:id', 'user', async ({ user, params }) => {
    const row = await q1(`DELETE FROM contract_documents WHERE id=$1 AND owner_id=$2 RETURNING id, object_key`, [mustUuid(params.id), user!.id])
    if (!row) throw notFound('Contract document not found.')
    await deleteObject(row.object_key)
    return { ok: true }
  }],
]
