import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'

const TEST_EMAIL = 'buddy-token-cmd@projectshq.test'
let testUserId = 0

beforeAll(async () => {
  await refreshDatabase()

  const password = await Bun.password.hash('BuddyTokenPass123!')
  const now = new Date().toISOString()
  await db.unsafe(
    'INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ['Buddy Token Test', TEST_EMAIL, password, now, now],
  )
  const row = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [TEST_EMAIL])) as unknown as Array<{ id: number }>)[0]
  testUserId = Number(row!.id)
})

afterAll(async () => {
  if (testUserId) {
    try {
      await db.unsafe('DELETE FROM personal_access_tokens WHERE user_id = ?', [testUserId])
      await db.unsafe('DELETE FROM users WHERE id = ?', [testUserId])
    }
    catch {}
  }
})

describe('buddy auth:token command helper', () => {
  it('mints a verifiable personal access token for an existing user', async () => {
    const minted = await mintPersonalAccessTokenByEmail({
      email: `  ${TEST_EMAIL.toUpperCase()}  `,
      name: 'buddy-cmd-test-device',
      scopes: ['*'],
    })

    expect(minted.token_type).toBe('Bearer')
    expect(minted.user.id).toBe(testUserId)
    expect(minted.user.email).toBe(TEST_EMAIL)
    expect(minted.name).toBe('buddy-cmd-test-device')
    expect(minted.access_token.length).toBeGreaterThan(20)
    expect(minted.expires_at).not.toBeNull()
    const daysUntilExpiry = (new Date(minted.expires_at!).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    expect(daysUntilExpiry).toBeGreaterThan(300)

    const validated = await Auth.validateToken(minted.access_token)
    expect(validated).toBe(true)
  })

  it('rejects unknown email addresses', async () => {
    await expect(
      mintPersonalAccessTokenByEmail({ email: 'nobody@projectshq.test' }),
    ).rejects.toThrow('No user found')
  })
})
