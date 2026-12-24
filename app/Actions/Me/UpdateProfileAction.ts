import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, jsonResponse, readJsonBody } from '../../Support/access'
import { first, invalid } from '../../Support/cards'

export default new Action({
  name: 'UpdateProfileAction',
  description: 'PATCH /me/profile',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : user.name
    let githubLogin: string | null | undefined

    if (body.github_login !== undefined) {
      const cleaned = String(body.github_login ?? '').trim().replace(/^@/, '')
      if (cleaned && !/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(cleaned))
        return invalid('github_login', 'Enter a valid GitHub username (letters, numbers, single hyphens, max 39 chars).')

      githubLogin = cleaned || null
    }

    let avatar: string | null | undefined

    if (body.avatar !== undefined) {
      const cleaned = String(body.avatar ?? '').trim()

      if (cleaned) {
        let parsed: URL

        try {
          parsed = new URL(cleaned)
        }
        catch {
          return invalid('avatar', 'Avatar must be a valid https:// URL.')
        }

        if (parsed.protocol !== 'https:' || cleaned.length > 500)
          return invalid('avatar', 'Avatar must be an https:// URL up to 500 characters.')

        avatar = parsed.toString()
      }
      else {
        avatar = null
      }
    }

    const now = new Date().toISOString()
    await db.transaction(async () => {
      const sets = ['name = ?', 'updated_at = ?']
      const params: unknown[] = [name, now]

      if (githubLogin !== undefined) {
        sets.push('github_login = ?')
        params.push(githubLogin)
      }

      if (avatar !== undefined) {
        sets.push('avatar = ?')
        params.push(avatar)
      }

      params.push(user.id)
      await db.unsafe(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params)

      if (name !== user.name) {
        await db.unsafe('UPDATE cards SET assignee_name = ? WHERE assignee_user_id = ?', [name, user.id])
      }

      if (avatar !== undefined) {
        await db.unsafe('UPDATE cards SET assignee_avatar = ? WHERE assignee_user_id = ?', [avatar, user.id])
      }
    })
    const updated = await first('SELECT id, name, email, avatar, github_login FROM users WHERE id = ?', [user.id])
    return jsonResponse({ user: updated })
  },
})
