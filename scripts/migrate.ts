// Applies db/migrations/*.sql in order, once each, with a checksum guard. Usage: pnpm migrate
import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import pg from 'pg'

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1) }
const dir = join(process.cwd(), 'db', 'migrations')
const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false }, max: 1 })
const sum = (s: string) => createHash('sha256').update(s).digest('hex')

;(async () => {
  const c = await pool.connect()
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`)
    await c.query(`SELECT pg_advisory_lock(727001)`)
    const done = new Map((await c.query(`SELECT name, checksum FROM schema_migrations`)).rows.map((r) => [r.name, r.checksum]))
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = readFileSync(join(dir, f), 'utf8'), cs = sum(sql)
      if (done.has(f)) { if (done.get(f) !== cs) throw new Error(`Migration ${f} was changed after it was applied. Add a new migration instead.`); continue }
      await c.query('BEGIN'); try { await c.query(sql); await c.query(`INSERT INTO schema_migrations (name, checksum) VALUES ($1,$2)`, [f, cs]); await c.query('COMMIT') } catch (e) { await c.query('ROLLBACK'); throw e }
      console.log('applied', f)
    }
    console.log('migrations up to date')
  } finally { c.release(); await pool.end() }
})().catch((e) => { console.error(e.message); process.exit(1) })
