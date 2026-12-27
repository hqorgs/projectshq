import { Action } from '@stacksjs/actions/runtime'
import { pushCommentToGitHub } from '../../Services/GitHub/sync'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody, recordActivity } from '../../Support/access'
import { first, invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'
import { commentSnippet } from '../../Support/inbox'
import { MAX_TEXT_FIELD } from '../../Support/input'
import { publicComment } from '../../Support/presenters'

export default new Action({
  name: 'CreateCommentAction',
  description: 'POST /cards/:cardId/comments',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    if (body.post_to_github !== undefined && typeof body.post_to_github !== 'boolean')
      return invalid('post_to_github', 'Choose whether to publish this comment.')

    const text = String(body.body || '').trim().slice(0, MAX_TEXT_FIELD)
    if (!text)
      return jsonResponse({ error: 'Comment text is required' }, 400)

    const now = new Date().toISOString()
    let comment = await first(
      `INSERT INTO card_comments (card_id, user_id, author_name, author_avatar, body, posted_to_github, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?) RETURNING *`,
      [card.id, user.id, user.name, user.avatar || null, text, now, now],
    )

    let githubError: string | null = null

    if (body.post_to_github === true && card.github_issue_number) {
      try {
        comment = await pushCommentToGitHub(comment.id)
      }
      catch (err) {
        githubError = err instanceof Error ? err.message : 'Could not post comment to GitHub'
      }
    }

    await recordActivity({
      workspaceId: card.workspace_id,
      boardId: card.board_id,
      cardId: card.id,
      actorUserId: user.id,
      actorName: user.name,
      action: 'comment.created',
      summary: `Commented on ${card.card_key}${comment.posted_to_github ? ' (GitHub)' : ''}: ${commentSnippet(text)}`,
      metadata: { comment_id: comment.id },
    })
    publishWorkspaceEvent({ type: 'comment.created', workspaceId: card.workspace_id, boardId: card.board_id, cardId: card.id, actorUserId: user.id, actorName: user.name })

    return jsonResponse({ comment: publicComment(comment), githubError }, 201)
  },
})
