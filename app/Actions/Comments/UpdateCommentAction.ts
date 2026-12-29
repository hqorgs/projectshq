import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { pushCommentEditToGitHub } from '../../Services/GitHub/sync'
import { canManageWorkspace, currentUser, findOwnedCard, readJsonBody } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { MAX_TEXT_FIELD } from '../../Support/input'
import { publicComment } from '../../Support/presenters'

export default new Action({
  name: 'UpdateCommentAction',
  description: 'PATCH /comments/:commentId',
  method: 'PATCH',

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

    const body = await readJsonBody(request)
    const text = String(body.body || '').trim().slice(0, MAX_TEXT_FIELD)
    if (!text)
      return response.json({ error: 'Comment text is required' }, 400)

    const expectedUpdatedAt = body.expected_updated_at
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== comment.updated_at)
      return response.json({ error: 'This comment has changed. Reload it before saving.', updated_at: comment.updated_at }, 409)

    const now = new Date().toISOString()
    const updated = expectedUpdatedAt !== undefined
      ? await first(
          'UPDATE card_comments SET body = ?, updated_at = ?, github_updated_at = COALESCE(github_updated_at, ?) WHERE id = ? AND updated_at IS ? RETURNING *',
          [text, now, now, comment.id, expectedUpdatedAt],
        )
      : await first(
          'UPDATE card_comments SET body = ?, updated_at = ?, github_updated_at = COALESCE(github_updated_at, ?) WHERE id = ? RETURNING *',
          [text, now, now, comment.id],
        )
    if (!updated) {
      const latest = await first<{ updated_at: string | null }>('SELECT updated_at FROM card_comments WHERE id = ?', [comment.id])
      return response.json({ error: 'This comment has changed. Reload it before saving.', updated_at: latest?.updated_at ?? null }, 409)
    }
    let finalComment = updated
    let githubError: string | null = null

    if (comment.posted_to_github && comment.github_comment_id) {
      try {
        finalComment = await pushCommentEditToGitHub(comment.id)
      }
      catch (err) {
        githubError = err instanceof Error ? err.message : 'Could not update GitHub comment'
      }
    }

    publishWorkspaceEvent({ type: 'comment.updated', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })
    return response.json({ comment: publicComment(finalComment), ...(githubError ? { githubError } : {}) })
  },
})
