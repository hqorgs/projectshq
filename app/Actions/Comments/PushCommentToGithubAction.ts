import { Action } from '@stacksjs/actions/runtime'
import { pushCommentToGitHub } from '../../Services/GitHub/sync'
import { currentUser, findOwnedCard, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { publicComment } from '../../Support/presenters'

export default new Action({
  name: 'PushCommentToGithubAction',
  description: 'POST /comments/:commentId/push-github',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const comment = await first('SELECT * FROM card_comments WHERE id = ? AND user_id = ?', [Number(request.params.commentId), user.id])
    if (!comment || !await findOwnedCard(user, comment.card_id))
      return jsonResponse({ error: 'Comment not found' }, 404)

    try {
      return jsonResponse({ comment: publicComment(comment.posted_to_github ? comment : await pushCommentToGitHub(comment.id)) })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Could not post comment' }, 409)
    }
  },
})
