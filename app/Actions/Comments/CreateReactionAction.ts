import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { currentUser, findOwnedCard, readJsonBody } from '../../Support/access'
import { hydrateCommentReactions } from '../../Support/board-data'
import { first, invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateReactionAction',
  description: 'POST /comments/:commentId/reactions',
  method: 'POST',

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

    const body = await readJsonBody(request)
    const emoji = String(body.emoji || '').trim().slice(0, 16)
    if (!emoji)
      return invalid('emoji', 'Choose an emoji reaction.')

    const existing = await first('SELECT id FROM card_comment_reactions WHERE comment_id = ? AND user_id = ? AND emoji = ?', [comment.id, user.id, emoji])

    if (existing) {
      await db.deleteFrom('card_comment_reactions').where('id', '=', existing.id).execute()
    }
    else {
      await db.unsafe(
        'INSERT OR IGNORE INTO card_comment_reactions (comment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
        [comment.id, user.id, emoji, new Date().toISOString()],
      )
    }

    const map = await hydrateCommentReactions([comment.id], user.id)
    publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return response.json({ ok: true, comment_id: comment.id, reactions: map.get(comment.id) ?? [] })
  },
})
