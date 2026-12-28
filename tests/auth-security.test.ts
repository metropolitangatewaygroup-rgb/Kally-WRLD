import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, verifyPassword, emailCodeHash, matchesEmailCode } from '../lib/server/auth-security'

process.env.SESSION_SECRET = 't'.repeat(40)

describe('Kally auth security primitives', () => {
  it('hashes passwords with scrypt and verifies only the matching password', async () => {
    const password = 'Example-Password-123!'
    const hash = await hashPassword(password)
    assert.match(hash, /^scrypt\$32768\$8\$1\$/)
    assert.notEqual(hash, password)
    assert.equal(await verifyPassword(password, hash), true)
    assert.equal(await verifyPassword('Wrong-Password-123!', hash), false)
    assert.equal(await verifyPassword(password, null), false)
  })

  it('binds one-time code hashes to a user and purpose', () => {
    const code = '104928'
    const hash = emailCodeHash('user-1', 'verify_email', code)
    assert.equal(matchesEmailCode('user-1', 'verify_email', code, hash), true)
    assert.equal(matchesEmailCode('user-2', 'verify_email', code, hash), false)
    assert.equal(matchesEmailCode('user-1', 'password_reset', code, hash), false)
  })
})
