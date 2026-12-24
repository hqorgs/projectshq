import { Action } from '@stacksjs/actions/runtime'
import { currentUser, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListTokensAction',
  description: 'GET /me/tokens',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const tokens = await rows<any>(
      `SELECT id, name, scopes, expires_at, created_at, updated_at
       FROM oauth_access_tokens
       WHERE (tokenable_id = ? OR user_id = ?) AND revoked = 0
       ORDER BY id DESC LIMIT 50`,
      [user.id, user.id],
    )
    return jsonResponse({ tokens })
  },
})
