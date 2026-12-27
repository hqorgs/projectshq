import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureTeamMemberBoard, ensureUserWorkspace, jsonResponse, recordActivity, resolveUserTeamContext } from '../../Support/access'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'CreateMemberBoardAction',
  description: 'POST /team/members/:userId/board',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const targetUserId = Number(request.params?.userId)
    if (!Number.isFinite(targetUserId) || targetUserId <= 0)
      return jsonResponse({ error: 'Invalid team member id' }, 400)

    const teamContext = await resolveUserTeamContext(user.id, request)
    const workspace = await ensureUserWorkspace(user, request, teamContext)
    const roster = teamContext.activeTeam?.members?.length
      ? teamContext.activeTeam.members
      : [{ id: user.id, user_id: user.id, name: user.name, email: user.email, role: 'owner', status: 'active' }]

    const memberIndex = roster.findIndex(m => Number(m.user_id) === targetUserId)
    const member = memberIndex >= 0 ? roster[memberIndex]! : null
    if (!member)
      return jsonResponse({ error: 'Team member not found' }, 404)

    const ensured = await ensureTeamMemberBoard(workspace.id, {
      user_id: member.user_id,
      name: member.name,
      email: member.email,
    }, memberIndex)

    if (ensured.created) {
      await recordActivity({
        workspaceId: workspace.id,
        boardId: ensured.board.id,
        actorUserId: user.id,
        actorName: user.name,
        action: 'board.created',
        summary: `Created personal team board for ${member.name}.`,
      })
      publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, boardId: ensured.board.id, actorUserId: user.id, actorName: user.name })
    }

    return jsonResponse(ensured, ensured.created ? 201 : 200)
  },
})
