import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse } from '../../Support/access'
import { hydrateCommentReactions } from '../../Support/board-data'
import { publicComment } from '../../Support/presenters'

export default new Action({
  name: 'ListCommentsAction',
  description: 'GET /cards/:cardId/comments',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const commentRows = ((await db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id])) as unknown as any[]) ?? []
    const reactionMap = await hydrateCommentReactions(commentRows.map(c => Number(c.id)), user.id)
    return jsonResponse({ comments: commentRows.map(c => publicComment(c, reactionMap.get(Number(c.id)) ?? [])) })
  },
})
