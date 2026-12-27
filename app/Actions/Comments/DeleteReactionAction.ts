import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse } from '../../Support/access'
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
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const comment = await first('SELECT * FROM card_comments WHERE id = ?', [Number(request.params?.commentId)])
    if (!comment)
      return jsonResponse({ error: 'Comment not found' }, 404)

    const card = await findOwnedCard(user, comment.card_id)
    if (!card)
      return jsonResponse({ error: 'Comment not found' }, 404)

    let emoji = String(request.params?.emoji || '')
    try {
      emoji = decodeURIComponent(emoji)
    }
    catch {
      return jsonResponse({ error: 'Unknown reaction' }, 422)
    }
    emoji = emoji.trim().slice(0, 16)
    await db.unsafe('DELETE FROM card_comment_reactions WHERE comment_id = ? AND user_id = ? AND emoji = ?', [comment.id, user.id, emoji])
    const map = await hydrateCommentReactions([comment.id], user.id)
    publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, comment_id: comment.id, reactions: map.get(comment.id) ?? [] })
  },
})
