import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { canManageWorkspace, currentUser, ensureUserWorkspace, readJsonBody, resolveUserTeamContext } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'

export default new Action({
  name: 'CreateInvitationAction',
  description: 'POST /team/invitations',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return response.json({ error: 'Unauthorized' }, 401)

    const teamContext = await resolveUserTeamContext(user.id, request)
    if (!teamContext.activeTeam)
      return response.json({ error: 'Create or switch to a team workspace before inviting members.' }, 400)

    const workspace = await ensureUserWorkspace(user, request, teamContext)
    if (!await canManageWorkspace(user.id, workspace.id, teamContext.activeTeam.id))
      return response.json({ error: 'Workspace administrator access required.' }, 403)

    const body = await readJsonBody(request)
    const emailCheck = await checkInput<{ email: string }>({ email: body.email }, { email: 'ContactEmail' })
    if (!emailCheck.ok)
      return invalid('email', emailCheck.message)

    const email = emailCheck.value.email

    const alreadyMember = await first(
      `SELECT tm.id FROM team_members tm JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = ? AND tm.status = 'active' AND LOWER(u.email) = LOWER(?) LIMIT 1`,
      [teamContext.activeTeam.id, email],
    )
    if (alreadyMember)
      return response.json({ error: 'That person is already an active member of this team.' }, 409)

    const role = ['admin', 'member'].includes(String(body.role || 'member')) ? String(body.role || 'member') : 'member'
    const rawToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
    const tokenHash = createHash('sha256').update(rawToken).digest('hex')
    const pendingKey = `${teamContext.activeTeam.id}:${email}`
    const now = new Date().toISOString()
    const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString()
    // An invitation nobody accepted in time must not stop the next one.
    await db
      .updateTable('team_invitations')
      .set({ status: 'expired', pending_key: null, updated_at: now })
      .where('pending_key', '=', pendingKey)
      .where('expires_at', '<=', now)
      .execute()
    const existing = await first('SELECT id FROM team_invitations WHERE pending_key = ? AND status = \'pending\' LIMIT 1', [pendingKey])
    if (existing)
      return response.json({ error: 'A pending invitation already exists for this email.' }, 409)

    const invitation = await first(
      `INSERT INTO team_invitations (team_id, email, role, token_hash, pending_key, invited_by_user_id, status, delivery_status, expires_at, created_at, updated_at, uuid)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 'queued', ?, ?, ?, ?)
       RETURNING id, team_id, email, role, status, delivery_status, expires_at, created_at`,
      [teamContext.activeTeam.id, email, role, tokenHash, pendingKey, user.id, expiresAt, now, now, crypto.randomUUID()],
    )
    const appUrl = (process.env.APP_URL || 'https://projectshq.org').replace(/\/$/, '')
    return new Response(JSON.stringify({
      invitation,
      invite_token: rawToken,
      invite_url: `${appUrl}/register?invite=${rawToken}`,
    }), {
      status: 201,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  },
})
