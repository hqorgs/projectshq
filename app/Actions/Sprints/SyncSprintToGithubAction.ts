import { Action } from '@stacksjs/actions/runtime'
import { syncSprintToGitHubMilestone } from '../../Services/GitHub/sync'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'SyncSprintToGithubAction',
  description: 'POST /sprints/:sprintId/sync-github',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const sprint = await first('SELECT * FROM sprints WHERE id = ?', [Number(request.params?.sprintId)])
    if (!sprint)
      return jsonResponse({ error: 'Sprint not found' }, 404)

    const board = await findOwnedBoard(user, sprint.board_id)
    if (!board)
      return jsonResponse({ error: 'Sprint not found' }, 404)

    try {
      const result = await syncSprintToGitHubMilestone(sprint.id)
      publishWorkspaceEvent({ type: 'sprint.updated', workspaceId: board.workspace_id, boardId: sprint.board_id, actorUserId: user.id, actorName: user.name })
      return jsonResponse({ ok: true, ...result })
    }
    catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Could not sync milestone to GitHub.' }, 409)
    }
  },
})
