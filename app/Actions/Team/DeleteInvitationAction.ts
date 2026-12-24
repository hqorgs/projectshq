import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, resolveUserTeamContext } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'DeleteInvitationAction',
  description: 'DELETE /team/invitations/:invitationId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return jsonResponse({ error: 'Invitation not found' }, 404)

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const invId = Number(request.params?.invitationId)
    const inv = await first('SELECT id FROM team_invitations WHERE id = ? AND team_id = ?', [invId, teamContext.activeTeam.id])
    if (!inv)
      return jsonResponse({ error: 'Invitation not found' }, 404)

    const now = new Date().toISOString()
    await db.unsafe(
      'UPDATE team_invitations SET status = \'revoked\', pending_key = NULL, revoked_at = ?, updated_at = ? WHERE id = ?',
      [now, now, invId],
    )
    return jsonResponse({ ok: true, id: invId })
  },
})
