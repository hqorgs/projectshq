import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { currentUser, findOwnedCard } from '../../Support/access'
import { hydrateCommentReactions } from '../../Support/board-data'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteReactionAction',
  description: 'DELETE /comments/:commentId/reactions/:emoji',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return response.json({ error: 'Unauthorized' }, 401)

    const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
    if (!comment)
      return response.json({ error: 'Comment not found' }, 404)

    const card = await findOwnedCard(user, comment.card_id)
    if (!card)
      return response.json({ error: 'Comment not found' }, 404)

    let emoji = String(request.params?.emoji || '')
    try {
      emoji = decodeURIComponent(emoji)
    }
    catch {
      return response.json({ error: 'Unknown reaction' }, 422)
    }
    emoji = emoji.trim().slice(0, 16)
    await db
      .deleteFrom('card_comment_reactions')
      .where('comment_id', '=', comment.id)
      .where('user_id', '=', user.id)
      .where('emoji', '=', emoji)
      .execute()
    const map = await hydrateCommentReactions([comment.id], user.id)
    publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return response.json({ ok: true, comment_id: comment.id, reactions: map.get(comment.id) ?? [] })
  },
})
