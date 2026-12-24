import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedCard, jsonResponse } from '../../Support/access'

export default new Action({
  name: 'ListActivitiesAction',
  description: 'GET /cards/:cardId/activities',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const card = await findOwnedCard(user, Number(request.params?.cardId))
    if (!card)
      return jsonResponse({ error: 'Card not found' }, 404)

    const url = new URL(request.url, 'http://localhost')
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 30))
    const rawBefore = Number(url.searchParams.get('before_id'))
    const hasBefore = Number.isSafeInteger(rawBefore) && rawBefore > 0
    const activities = ((await db.unsafe(
      hasBefore
        ? 'SELECT * FROM activity_logs WHERE card_id = ? AND id < ? ORDER BY id DESC LIMIT ?'
        : 'SELECT * FROM activity_logs WHERE card_id = ? ORDER BY id DESC LIMIT ?',
      hasBefore ? [card.id, rawBefore, limit + 1] : [card.id, limit + 1],
    )) as unknown as any[]) ?? []
    const hasMore = activities.length > limit
    const page = hasMore ? activities.slice(0, limit) : activities
    const nextBeforeId = hasMore && page.length ? Number(page[page.length - 1].id) : null
    return jsonResponse({ activities: page, nextBeforeId })
  },
})
