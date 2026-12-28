// One-off, idempotent: encrypts legacy plaintext bank/payout account numbers, then blanks the plaintext.
// Usage: DATABASE_URL=... BANK_ENC_KEY=... pnpm encrypt-bank-data
import pg from 'pg'
import { encryptField, fingerprint } from '../lib/server/crypto'

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1) }
const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false }, max: 1 })

;(async () => {
  const c = await pool.connect()
  try {
    encryptField('0000000000') // fails fast if the key is missing or malformed
    await c.query('BEGIN')
    const banks = (await c.query(`SELECT id, bank_code, account_number FROM bank_accounts WHERE account_number IS NOT NULL FOR UPDATE`)).rows
    for (const b of banks) await c.query(`UPDATE bank_accounts SET account_number_enc=$2, account_last4=right($5,4), account_fingerprint=$3, account_number=NULL WHERE id=$1 AND account_number=$4`, [b.id, encryptField(b.account_number), fingerprint(b.bank_code, b.account_number), b.account_number, b.account_number])
    const pays = (await c.query(`SELECT id, account_number FROM payouts WHERE account_number IS NOT NULL FOR UPDATE`)).rows
    for (const p of pays) await c.query(`UPDATE payouts SET account_number_enc=$2, account_number=NULL WHERE id=$1 AND account_number=$3`, [p.id, encryptField(p.account_number), p.account_number])
    await c.query('COMMIT')
    console.log(`encrypted ${banks.length} bank accounts and ${pays.length} payouts`)
  } catch (e: any) { await c.query('ROLLBACK').catch(() => {}); console.error(e.message); process.exitCode = 1 } finally { c.release(); await pool.end() }
})()
