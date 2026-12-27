import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, isCompletedColumn, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'ShowBurndownAction',
  description: 'GET /sprints/:sprintId/burndown',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
    if (!sprint || !await findOwnedBoard(user, sprint.board_id))
      return jsonResponse({ error: 'Sprint not found' }, 404)

    const cols = ((await db.unsafe('SELECT id, state_category, github_state_mapping FROM board_columns WHERE board_id = ?', [sprint.board_id])) as unknown as any[]) ?? []
    const closedColIds = new Set(cols.filter(isCompletedColumn).map(c => Number(c.id)))
    const canceledColIds = new Set(cols.filter(c => c.state_category === 'canceled').map(c => Number(c.id)))
    const found = ((await db.unsafe('SELECT id, column_id, story_points, completed_at, created_at, updated_at FROM cards WHERE board_id = ? AND sprint_id = ? AND is_archived = 0', [sprint.board_id, sprint.id])) as unknown as any[]) ?? []
    // Canceled work is neither delivered nor left to do, the same way a completed cycle counts it.
    const sprintCards = found.filter(c => !canceledColIds.has(Number(c.column_id)))
    const fallbackStart = new Date().toISOString().slice(0, 10)
    const rawStartStr = String(sprint.start_date || sprint.created_at || fallbackStart).slice(0, 10)
    const parsedStart = Date.parse(`${rawStartStr}T00:00:00Z`)
    const startMs = Number.isFinite(parsedStart) ? parsedStart : Date.parse(`${fallbackStart}T00:00:00Z`)
    const defaultEndMs = startMs + 13 * 86400_000
    const parsedEnd = sprint.end_date ? Date.parse(`${String(sprint.end_date).slice(0, 10)}T00:00:00Z`) : Number.NaN
    const endMs = Number.isFinite(parsedEnd) ? Math.max(startMs + 86400_000, parsedEnd) : defaultEndMs
    const totalDays = Math.max(2, Math.min(45, Math.round((endMs - startMs) / 86400_000) + 1))
    const hasPoints = sprintCards.some(c => c.story_points != null && Number.isFinite(Number(c.story_points)) && Number(c.story_points) > 0)
    const weightOf = (c: any) => hasPoints
      ? (c.story_points != null && Number.isFinite(Number(c.story_points)) ? Math.max(0, Number(c.story_points)) : 0)
      : 1
    const totalScope = sprintCards.reduce((sum, c) => sum + weightOf(c), 0)
    const todayMs = Date.now()
    const points: Array<{ date: string, ideal: number, scope: number, completed: number | null }> = []

    for (let i = 0; i < totalDays; i++) {
      const dayMs = startMs + i * 86400_000
      const date = new Date(dayMs).toISOString().slice(0, 10)
      const ideal = Math.round((totalScope * (i / Math.max(1, totalDays - 1))) * 10) / 10
      const isFuture = dayMs > todayMs
      let done = 0

      if (!isFuture) {
        for (const c of sprintCards) {
          if (closedColIds.has(Number(c.column_id))) {
            const doneDay = String(c.completed_at || c.updated_at || c.created_at || date).slice(0, 10)
            if (doneDay <= date)
              done += weightOf(c)
          }
        }
      }

      points.push({ date, ideal, scope: totalScope, completed: isFuture ? null : done })
    }

    return jsonResponse({ sprint_id: sprint.id, total_scope: totalScope, measure: hasPoints ? 'points' : 'cards', points })
  },
})
