import { Action } from '@stacksjs/actions/runtime'
import { createToken } from '@stacksjs/auth'
import { currentUser, jsonResponse, readJsonBody } from '../../Support/access'
import { invalid } from '../../Support/cards'

export default new Action({
  name: 'CreateTokenAction',
  description: 'POST /me/tokens',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 80)
    if (!name)
      return invalid('name', 'Token name is required.')

    // Every token has full access. Promising less than that would hand one out as harmless.
    if (Array.isArray(body.scopes) && body.scopes.some(scope => scope !== '*'))
      return invalid('scopes', 'Tokens have full access. Limited scopes are not available.')

    const rawDays = Number(body.expires_in_days)
    const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.trunc(rawDays) : 90
    const minted = await createToken(Number(user.id), name, ['*'], { expiresInMinutes: days * 24 * 60 })
    return new Response(JSON.stringify({
      token: {
        id: Number(minted.accessToken.id),
        name: minted.accessToken.name,
        scopes: minted.accessToken.scopes,
        expires_at: minted.accessToken.expiresAt ? minted.accessToken.expiresAt.toISOString() : null,
        access_token: minted.plainTextToken,
        token_type: 'Bearer',
      },
    }), {
      status: 201,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  },
})
