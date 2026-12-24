import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, jsonResponse } from '../../Support/access'
import { first, invalid } from '../../Support/cards'

export default new Action({
  name: 'DeleteTokenAction',
  description: 'DELETE /me/tokens/:tokenId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const tokenId = Number(request.params?.tokenId)
    if (!Number.isSafeInteger(tokenId) || tokenId <= 0)
      return invalid('tokenId', 'Invalid token ID.')

    const existing = await first(
      'SELECT id FROM oauth_access_tokens WHERE id = ? AND (tokenable_id = ? OR user_id = ?) AND revoked = 0',
      [tokenId, user.id, user.id],
    )
    if (!existing)
      return jsonResponse({ error: 'Token not found' }, 404)

    await db.unsafe(
      'UPDATE oauth_access_tokens SET revoked = 1, updated_at = ? WHERE id = ? AND (tokenable_id = ? OR user_id = ?)',
      [new Date().toISOString(), tokenId, user.id, user.id],
    )
    return jsonResponse({ ok: true, id: tokenId })
  },
})
