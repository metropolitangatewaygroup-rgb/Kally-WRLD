// Postgres access for Kally accounts and app data. Files are stored in R2. Transactions use one pooled connection.
import { Pool, types } from 'pg'

types.setTypeParser(20, (v) => Number(v)) // bigint -> number (money fits in 2^53)
types.setTypeParser(1700, (v) => Number(v))

export type Row = Record<string, any>
export type Db = { q: (text: string, params?: unknown[]) => Promise<Row[]>; q1: (text: string, params?: unknown[]) => Promise<Row | null> }

let pool: Pool | undefined
export const getPool = (): Pool => {
  const injected = (globalThis as any).__KALLY_POOL as Pool | undefined
  if (injected) return injected
  if (pool) return pool
  const cs = process.env.DATABASE_URL || process.env.POSTGRES_URL
  if (!cs) throw new Error('DATABASE_URL is not set')
  pool = new Pool({ connectionString: cs, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 })
  pool.on('error', () => {})
  return pool
}

const wrap = (run: (t: string, p: unknown[]) => Promise<{ rows: Row[] }>): Db => {
  const q = async (t: string, p: unknown[] = []) => (await run(t, p)).rows
  return { q, q1: async (t, p = []) => (await q(t, p))[0] ?? null }
}
export const db: Db = wrap((t, p) => getPool().query(t, p as any[]))
export const { q, q1 } = db

export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const c = await getPool().connect()
  try {
    await c.query('BEGIN')
    const r = await fn(wrap((t, p) => c.query(t, p as any[])))
    await c.query('COMMIT')
    return r
  } catch (e) {
    try { await c.query('ROLLBACK') } catch {}
    throw e
  } finally { c.release() }
}
