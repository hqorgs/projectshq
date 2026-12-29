import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { canManageWorkspace, currentUser, ensureUserWorkspace, readJsonBody, resolveUserTeamContext } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
import { publishWorkspaceEvent } from '../../Support/events'

export default new Action({
  name: 'UpdateMemberAction',
  description: 'PATCH /team/members/:userId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return response.json({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return response.json({ error: 'No active team workspace.' }, 400)

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return response.json({ error: 'Workspace administrator access required.' }, 403)

    const targetUserId = Number(request.params?.userId)
    const member = await first(
      'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = \'active\' LIMIT 1',
      [teamContext.activeTeam.id, targetUserId],
    )
    if (!member)
      return response.json({ error: 'Team member not found' }, 404)

    const body = await readJsonBody(request)
    const roleCheck = await checkInput<{ role: string }>({ role: body.role }, { role: 'TeamRole' })
    if (!roleCheck.ok)
      return invalid('role', roleCheck.message)

    const role = roleCheck.value.role

    const callerRole = teamContext.activeTeam.role
    if ((role === 'owner' || member.role === 'owner') && callerRole !== 'owner')
      return response.json({ error: 'Only a workspace owner can assign or modify the owner role.' }, 403)

    if (member.role === 'owner' && role !== 'owner') {
      const owners = await first<{ n: number }>(
        'SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = \'owner\' AND status = \'active\'',
        [teamContext.activeTeam.id],
      )
      if (Number(owners?.n ?? 0) <= 1)
        return response.json({ error: 'Cannot demote the last workspace owner.' }, 409)
    }

    const now = new Date().toISOString()
    await db
      .updateTable('team_members')
      .set({ role, updated_at: now })
      .where('id', '=', member.id)
      .execute()
    publishWorkspaceEvent({ type: 'board.updated', workspaceId: workspace.id, actorUserId: user.id, actorName: user.name })
    return response.json({ ok: true, member: { id: member.id, team_id: member.team_id, user_id: member.user_id, role } })
  },
})
