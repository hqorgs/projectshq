import { Action } from '@stacksjs/actions/runtime'
import { canManageWorkspace, currentUser, ensureUserWorkspace, jsonResponse, resolveUserTeamContext } from '../../Support/access'
import { rows } from '../../Support/cards'

export default new Action({
  name: 'ListInvitationsAction',
  description: 'GET /team/invitations',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return jsonResponse({ invitations: [] })

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return jsonResponse({ error: 'Workspace administrator access required.' }, 403)

    const invitations = await rows<any>(
      `SELECT id, team_id, email, role, status, delivery_status, expires_at, accepted_at, revoked_at, created_at
       FROM team_invitations WHERE team_id = ? ORDER BY id DESC LIMIT 100`,
      [teamContext.activeTeam.id],
    )
    return jsonResponse({ invitations })
  },
})
