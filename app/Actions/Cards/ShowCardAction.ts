import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse } from '../../Support/access'
import { hydrateCardRelations, hydrateCommentReactions } from '../../Support/board-data'
import { deployments, rows } from '../../Support/cards'
import { formatCard, publicComment } from '../../Support/presenters'

export default new Action({
  name: 'ShowCardAction',
  description: 'GET /cards/:cardId',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const [rawChecklists, rawComments, rawActivities, relations, subIssues, cardDeployments] = await Promise.all([
      db.unsafe('SELECT * FROM card_checklists WHERE card_id = ? ORDER BY position ASC, id ASC', [card.id]) as unknown as Promise<any[]>,
      db.unsafe('SELECT * FROM card_comments WHERE card_id = ? ORDER BY id ASC', [card.id]) as unknown as Promise<any[]>,
      db.unsafe('SELECT * FROM activity_logs WHERE card_id = ? ORDER BY id DESC LIMIT 21', [card.id]) as unknown as Promise<any[]>,
      hydrateCardRelations(card.id),
      rows(
        'SELECT id, board_id, column_id, card_key, title, priority, assignee_name, is_archived FROM cards WHERE parent_card_id = ? AND is_archived = 0 ORDER BY position ASC, id ASC',
        [card.id],
      ),
      deployments(card.id),
    ])
    const checklists = rawChecklists ?? []
    const comments = rawComments ?? []
    const allActivities = rawActivities ?? []
    const hasMoreActivities = allActivities.length > 20
    const activities = hasMoreActivities ? allActivities.slice(0, 20) : allActivities
    const reactionMap = comments.length ? await hydrateCommentReactions(comments.map(c => Number(c.id)), user.id) : new Map()

    return jsonResponse({
      card: formatCard(card, { total: checklists.length, done: checklists.filter(i => Boolean(i.is_completed)).length }, comments.length),
      checklists: checklists.map(i => ({ ...i, is_completed: Boolean(i.is_completed) })),
      comments: comments.map(c => publicComment(c, reactionMap.get(Number(c.id)) ?? [])),
      activities,
      has_more_activities: hasMoreActivities,
      relations,
      sub_issues: subIssues,
      deployments: cardDeployments,
    })
  },
})
