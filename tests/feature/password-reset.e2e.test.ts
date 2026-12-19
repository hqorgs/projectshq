import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { passwordResets } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import ValidPasswordResetToken from '../../app/Middleware/ValidPasswordResetToken'
import LoginAction from '../../storage/framework/defaults/app/Actions/Auth/LoginAction'
import PasswordResetAction from '../../storage/framework/defaults/app/Actions/Password/PasswordResetAction'
import VerifyResetTokenAction from '../../storage/framework/defaults/app/Actions/Password/VerifyResetTokenAction'

function mockRequest(payload: Record<string, unknown>, url = 'https://projectshq.org/password/reset') {
  return {
    url,
    headers: new Headers({ 'Content-Type': 'application/json', 'Accept': 'application/json' }),
    get: (key: string) => payload[key],
    all: () => payload,
    json: async () => payload,
  } as any
}

describe('Password reset end-to-end flow', () => {
  const email = `reset-e2e-${Date.now()}@stacksjs.com`
  let userId = 0

  beforeAll(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    const hash = await Bun.password.hash('InitialPassword!2026', { algorithm: 'argon2id' })
    await db.unsafe(
      'INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['Reset E2E User', email, hash, now, now],
    )
    const row = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [email])) as unknown as Array<{ id: number }>)[0]
    userId = row!.id
  })

  afterAll(async () => {
    await db.unsafe('DELETE FROM password_resets WHERE email = ?', [email])
    await db.unsafe('DELETE FROM users WHERE id = ?', [userId])
  })

  it('rejects missing, invalid, and expired tokens before showing any reset form', async () => {
    const missingRes = await VerifyResetTokenAction.handle(mockRequest({})) as Response
    expect(missingRes.status).toBe(422)

    const bogusRes = await VerifyResetTokenAction.handle(mockRequest({
      email,
      token: 'not-a-real-token',
    })) as Response
    expect(bogusRes.status).toBe(400)

    // Capture a real token, then backdate expires_at by 2 hours to simulate an expired link
    let capturedToken = ''
    let capturedUrl = ''
    const sent = await passwordResets(email).sendEmail({
      deliver: async (delivery: { token: string, url: string }) => {
        capturedToken = delivery.token
        capturedUrl = delivery.url
      },
    })
    expect(sent).toBe(true)
    expect(capturedToken.length).toBeGreaterThan(20)
    expect(capturedUrl).toContain('/reset-password?token=')
    expect(capturedUrl).toContain(`email=${encodeURIComponent(email)}`)

    const past = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
    await db.unsafe('UPDATE password_resets SET expires_at = ? WHERE email = ?', [past, email])

    const expiredVerify = await VerifyResetTokenAction.handle(mockRequest({
      email,
      token: capturedToken,
    })) as Response
    expect(expiredVerify.status).toBe(400)

    const expiredReset = await PasswordResetAction.handle(mockRequest({
      email,
      token: capturedToken,
      password: 'NewStrongPassword!2026',
      password_confirmation: 'NewStrongPassword!2026',
    })) as Response
    expect(expiredReset.status).toBe(400)
  })

  it('verifies a valid token, resets the password, enforces single-use, and logs in with the new password', async () => {
    // Clear throttle row from previous test
    await db.unsafe('DELETE FROM password_resets WHERE email = ?', [email])

    let capturedToken = ''
    const sent = await passwordResets(email).sendEmail({
      deliver: async (delivery: { token: string }) => {
        capturedToken = delivery.token
      },
    })
    expect(sent).toBe(true)
    expect(capturedToken.length).toBeGreaterThan(20)

    const verifyOk = await VerifyResetTokenAction.handle(mockRequest({
      email,
      token: capturedToken,
    })) as Response
    expect(verifyOk.status).toBe(200)

    const mismatch = await PasswordResetAction.handle(mockRequest({
      email,
      token: capturedToken,
      password: 'NewStrongPassword!2026',
      password_confirmation: 'DifferentPassword!2026',
    })) as Response
    expect(mismatch.status).toBe(422)

    await db.unsafe(`INSERT INTO magic_link_tokens (email, user_id, token, expires_at)
      VALUES (?, ?, ?, datetime('now', '+1 hour'))`, [email, userId, crypto.randomUUID()])
    await db.unsafe("INSERT INTO email_suppressions (email, type) VALUES (?, 'manual')", [email])
    const resetOk = await PasswordResetAction.handle(mockRequest({
      email,
      token: capturedToken,
      password: 'NewStrongPassword!2026',
      password_confirmation: 'NewStrongPassword!2026',
    })) as Response
    expect(resetOk.status).toBe(200)
    expect(await db.unsafe('SELECT id FROM magic_link_tokens WHERE user_id = ? AND consumed_at IS NULL', [userId])).toHaveLength(0)
    expect(await db.unsafe('SELECT id FROM email_suppressions WHERE email = ?', [email])).toHaveLength(1)
    await db.unsafe('DELETE FROM email_suppressions WHERE email = ?', [email])

    // Single-use: reusing the token immediately fails
    const reuse = await VerifyResetTokenAction.handle(mockRequest({
      email,
      token: capturedToken,
    })) as Response
    expect(reuse.status).toBe(400)

    // Login with new password succeeds and returns an access token
    const loginRes = await LoginAction.handle(mockRequest({
      email,
      password: 'NewStrongPassword!2026',
    }, 'https://projectshq.org/login')) as Response
    expect(loginRes.status).toBe(200)
    const loginJson = await loginRes.json() as Record<string, any>
    expect(String(loginJson.access_token || loginJson.token || '').length).toBeGreaterThan(10)
  })

  it('redirects unauthenticated or invalid /reset-password visits to /login before rendering any DOM', async () => {
    let bare: Response | null = null
    try {
      await ValidPasswordResetToken.handle(new Request('https://projectshq.org/reset-password') as any)
    }
    catch (thrown) {
      bare = thrown as Response
    }
    expect(bare).toBeInstanceOf(Response)
    expect(bare!.status).toBe(302)
    expect(bare!.headers.get('location')).toBe('/login')
    expect(await bare!.text()).toBe('')

    let expired: Response | null = null
    try {
      await ValidPasswordResetToken.handle(
        new Request(`https://projectshq.org/reset-password?token=expired-token&email=${encodeURIComponent(email)}`) as any,
      )
    }
    catch (thrown) {
      expired = thrown as Response
    }
    expect(expired).toBeInstanceOf(Response)
    expect(expired!.status).toBe(302)
    expect(expired!.headers.get('location')).toBe('/login?error=reset_expired')
    expect(await expired!.text()).toBe('')

    await db.unsafe('DELETE FROM password_resets WHERE email = ?', [email])
    let freshToken = ''
    await passwordResets(email).sendEmail({
      deliver: async (delivery: { token: string }) => {
        freshToken = delivery.token
      },
    })
    const allowed = await ValidPasswordResetToken.handle(
      new Request(`https://projectshq.org/reset-password?token=${encodeURIComponent(freshToken)}&email=${encodeURIComponent(email)}`) as any,
    )
    expect(allowed).toBeUndefined()
  })
})
