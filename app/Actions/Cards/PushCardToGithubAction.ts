import { Action } from '@stacksjs/actions/runtime'
import { PublishConflict } from '../../Services/GitHub/push'
import { pushCardToGitHub } from '../../Services/GitHub/sync'
import { currentUser, findOwnedCard, jsonResponse, readJsonBody } from '../../Support/access'
import { formatUpdatedCard } from '../../Support/presenters'

export default new Action({
  name: 'PushCardToGithubAction',
  description: 'POST /cards/:cardId/push-github',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const body = await readJsonBody(request)
    if (body.revision !== undefined && body.revision !== card.revision)
      return jsonResponse({ error: new PublishConflict().message, revision: card.revision }, 409)

    try {
      const result = await pushCardToGitHub(card.id, {
        expectedRevision: card.revision,
        targetRepo: body.github_repo ? String(body.github_repo).trim() : null,
        actorName: user.name,
      })
      return jsonResponse({ ok: true, action: result.action, card: await formatUpdatedCard(result.card) })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Failed to push card to GitHub' }, err instanceof PublishConflict ? 409 : 400)
    }
  },
})
