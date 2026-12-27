import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, resolveUserTeamContext } from '../../Support/access'
import { first } from '../../Support/cards'
import { closeUserStreams, publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'DeleteMemberAction',
  description: 'DELETE /team/members/:userId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return jsonResponse({ error: 'No active team workspace.' }, 400)

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const targetUserId = Number(request.params?.userId)
    const member = await first(
      'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = \'active\' LIMIT 1',
      [teamContext.activeTeam.id, targetUserId],
    )
    if (!member)
      return jsonResponse({ error: 'Team member not found' }, 404)
    if (member.role === 'owner' && teamContext.activeTeam.role !== 'owner')
      return jsonResponse({ error: 'Only a workspace owner can remove another owner.' }, 403)

    if (member.role === 'owner') {
      const owners = await first<{ n: number }>(
        'SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = \'owner\' AND status = \'active\'',
        [teamContext.activeTeam.id],
      )
      if (Number(owners?.n ?? 0) <= 1)
        return jsonResponse({ error: 'Cannot remove the last workspace owner.' }, 409)
    }

    const now = new Date().toISOString()
    await db.transaction(async () => {
      await db.unsafe('UPDATE team_members SET status = \'removed\', updated_at = ? WHERE id = ?', [now, member.id])
      const countRow = await first<{ n: number }>('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = \'active\'', [teamContext.activeTeam!.id])
      await db.unsafe('UPDATE teams SET member_count = ?, updated_at = ? WHERE id = ?', [Number(countRow?.n ?? 0), now, teamContext.activeTeam!.id])
    })
    closeUserStreams(workspace.id, targetUserId)
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return jsonResponse({ ok: true, user_id: targetUserId })
  },
})
