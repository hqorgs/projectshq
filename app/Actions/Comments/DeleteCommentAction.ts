import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { canManageWorkspace, currentUser, findOwnedCard, recordActivity } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteCommentAction',
  description: 'DELETE /comments/:commentId',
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

    const manager = await canManageWorkspace(user.id, card.workspace_id, user.selectedTeamId)
    if (Number(comment.user_id) !== Number(user.id) && !manager)
      return response.json({ error: 'Forbidden' }, 403)

    await db.transaction(async () => {
      if (comment.github_comment_id) {
        await db.unsafe(
          'INSERT OR IGNORE INTO github_comment_tombstones (card_id, github_comment_id) VALUES (?, ?)',
          [card.id, String(comment.github_comment_id)],
        )
      }

      await db.deleteFrom('card_comment_reactions').where('comment_id', '=', comment.id).execute()
      await db.deleteFrom('card_comments').where('id', '=', comment.id).execute()
      await recordActivity({
        workspaceId: card.workspace_id,
        boardId: card.board_id,
        cardId: card.id,
        actorUserId: user.id,
        actorName: user.name,
        action: 'comment.deleted',
        summary: `Deleted a comment on ${card.card_key}`,
      })
    })

    publishWorkspaceEvent({ type: 'comment.deleted', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return response.json({ ok: true, deleted: true, id: comment.id })
  },
})
