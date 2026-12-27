import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { createHash } from 'node:crypto'
import { currentUser, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'

export default new Action({
  name: 'AcceptInvitationAction',
  description: 'POST /team/invitations/accept',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const body = await readJsonBody(request)
    const token = String(body.token || '').trim()
    if (!token || token.length < 16 || token.length > 200)
      return invalid('token', 'A valid invitation token is required.')

    const tokenHash = createHash('sha256').update(token).digest('hex')
    const outcome = await db.transaction(async () => {
      const inv = await first<any>('SELECT * FROM team_invitations WHERE token_hash = ? LIMIT 1', [tokenHash])
      if (!inv || inv.status !== 'pending')
        return { status: 404, body: { error: 'Invitation not found or already used.' } }
      if (inv.expires_at && Date.parse(inv.expires_at) < Date.now())
        return { status: 410, body: { error: 'This invitation has expired.' } }
      if (String(inv.email || '').toLowerCase() !== String(user.email || '').toLowerCase())
        return { status: 403, body: { error: 'Sign in with the invited email address to accept this invitation.' } }

      const now = new Date().toISOString()
      const existingMember = await first<any>(
        'SELECT * FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1',
        [inv.team_id, user.id],
      )

      // An invitation lets someone in. It never changes the role of a member who is already here.
      const role = existingMember?.status === 'active' ? existingMember.role : inv.role || 'member'

      if (existingMember) {
        await db.unsafe(
          'UPDATE team_members SET status = \'active\', role = ?, updated_at = ? WHERE id = ?',
          [role, now, existingMember.id],
        )
      }
      else {
        await db.unsafe(
          'INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, \'active\', ?, ?)',
          [crypto.randomUUID(), inv.team_id, user.id, role, now, now],
        )
      }

      const countRow = await first<{ n: number }>('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = \'active\'', [inv.team_id])
      await db.unsafe('UPDATE teams SET member_count = ?, updated_at = ? WHERE id = ?', [Number(countRow?.n ?? 1), now, inv.team_id])
      await db.unsafe(
        'UPDATE team_invitations SET status = \'accepted\', pending_key = NULL, accepted_by_user_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?',
        [user.id, now, now, inv.id],
      )
      return { status: 200, body: { ok: true, team_id: inv.team_id, role } }
    })
    return jsonResponse(outcome.body, outcome.status)
  },
})
