import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { canManageWorkspace, currentUser, ensureUserWorkspace, resolveUserTeamContext } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'DeleteInvitationAction',
  description: 'DELETE /team/invitations/:invitationId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return response.json({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return response.json({ error: 'Invitation not found' }, 404)

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return response.json({ error: 'Workspace administrator access required.' }, 403)

    const invId = Number(request.params?.invitationId)
    const inv = await first('SELECT id FROM team_invitations WHERE id = ? AND team_id = ?', [invId, teamContext.activeTeam.id])
    if (!inv)
      return response.json({ error: 'Invitation not found' }, 404)

    const now = new Date().toISOString()
    await db
      .updateTable('team_invitations')
      .set({ status: 'revoked', pending_key: null, revoked_at: now, updated_at: now })
      .where('id', '=', invId)
      .execute()
    return response.json({ ok: true, id: invId })
  },
})
