import { Action } from '@stacksjs/actions/runtime'
import { createHash } from 'node:crypto'
import { jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'PreviewInvitationAction',
  description: 'GET /team/invitations/preview',
  method: 'GET',

  async handle(request) {
    const token = (new URL(request.url, 'http://localhost').searchParams.get('token') || '').trim()
    if (!token || token.length < 16 || token.length > 200)
      return jsonResponse({ error: 'Invalid invitation token.' }, 400)

    const tokenHash = createHash('sha256').update(token).digest('hex')
    const inv = await first<any>(
      `SELECT ti.id, ti.email, ti.role, ti.status, ti.expires_at, t.name AS team_name
       FROM team_invitations ti
       JOIN teams t ON t.id = ti.team_id
       WHERE ti.token_hash = ? LIMIT 1`,
      [tokenHash],
    )
    if (!inv || inv.status !== 'pending')
      return jsonResponse({ error: 'Invitation not found or no longer active.' }, 404)
    if (inv.expires_at && Date.parse(inv.expires_at) < Date.now())
      return jsonResponse({ error: 'This invitation has expired.' }, 410)

    const [localPart, domainPart] = String(inv.email || '').split('@')
    const maskedEmail = localPart && domainPart ? `${localPart.slice(0, 2)}***@${domainPart}` : ''
    return jsonResponse({
      invitation: {
        team_name: inv.team_name,
        role: inv.role,
        masked_email: maskedEmail,
        expires_at: inv.expires_at,
      },
    })
  },
})
