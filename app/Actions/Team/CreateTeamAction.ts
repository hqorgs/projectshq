import { Action } from '@stacksjs/actions/runtime'
import { buildActiveTeamCookie } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { currentUser, ensureUserWorkspace, jsonResponse, readJsonBody, resolveUserTeamContext } from '../../Support/access'
import { first, invalid } from '../../Support/cards'

const TEAM_NAME_MAX_LENGTH = 100
const TEAM_DESCRIPTION_MAX_LENGTH = 500

function sanitizeTeamName(value: unknown): string | null {
  if (typeof value !== 'string')
    return null
  const name = value.trim().replace(/\s+/g, ' ')
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > TEAM_NAME_MAX_LENGTH || /[\u0000-\u001F\u007F<>]/.test(name))
    return null
  return name
}

function sanitizeTeamDescription(value: unknown): string | null | undefined {
  if (value === undefined || value === null)
    return undefined
  if (typeof value !== 'string')
    return null
  const cleaned = value.trim()
  // eslint-disable-next-line no-control-regex
  if (cleaned.length > TEAM_DESCRIPTION_MAX_LENGTH || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F<>]/.test(cleaned))
    return null
  return cleaned || undefined
}

export default new Action({
  name: 'CreateTeamAction',
  description: 'POST /teams',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const body = await readJsonBody(request)
    const name = sanitizeTeamName(body.name)
    if (!name)
      return invalid('name', `Team name must be 1 to ${TEAM_NAME_MAX_LENGTH} characters on one line.`)

    const parsedDescription = sanitizeTeamDescription(body.description)
    if (parsedDescription === null)
      return invalid('description', `Team description must be at most ${TEAM_DESCRIPTION_MAX_LENGTH} characters without HTML brackets or control characters.`)
    const description = parsedDescription ?? null

    const now = new Date().toISOString()
    const team = await db.transaction(async () => {
      const created = await first<{ id: number, uuid: string, name: string, description: string | null, member_count: number, status: string }>(
        `INSERT INTO teams (uuid, name, description, member_count, status, created_at, updated_at)
         VALUES (?, ?, ?, 1, 'active', ?, ?)
         RETURNING id, uuid, name, description, member_count, status`,
        [crypto.randomUUID(), name, description, now, now],
      )
      if (!created)
        throw new Error('Could not create team workspace')

      await db.unsafe(
        `INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at)
         VALUES (?, ?, ?, 'owner', 'active', ?, ?)`,
        [crypto.randomUUID(), created.id, user.id, now, now],
      )
      return created
    })

    const scopedRequest = { headers: new Headers({ 'x-projectshq-team': String(team.id) }) }
    const teamContext = await resolveUserTeamContext(user.id, scopedRequest)
    const workspace = await ensureUserWorkspace(user, scopedRequest, teamContext)

    return new Response(JSON.stringify({
      ok: true,
      team: {
        id: Number(team.id),
        name: team.name,
        description: team.description,
        role: 'owner',
        current: true,
        memberCount: 1,
      },
      workspace,
    }), {
      status: 201,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Set-Cookie': buildActiveTeamCookie(Number(team.id)),
      },
    })
  },
})
