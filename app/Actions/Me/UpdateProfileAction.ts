import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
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
      const cleaned = String(body.github_login ?? '').trim()
      if (cleaned) {
        const checked = await checkInput<{ github_login: string }>({ github_login: cleaned }, { github_login: 'GithubHandle' })
        if (!checked.ok)
          return invalid('github_login', checked.message)
        githubLogin = checked.value.github_login
      }
      else {
        githubLogin = null
      }
    }

    let avatar: string | null | undefined

    if (body.avatar !== undefined) {
      const cleaned = String(body.avatar ?? '').trim()

      if (cleaned) {
        const checked = await checkInput<{ avatar: string }>({ avatar: cleaned }, { avatar: 'SafeUrl:https' })
        if (!checked.ok)
          return invalid('avatar', checked.message)
        if (checked.value.avatar.length > 500)
          return invalid('avatar', 'Avatar must be an https:// URL up to 500 characters.')

        avatar = new URL(checked.value.avatar).toString()
      }
      else {
        avatar = null
      }
    }

    const now = new Date().toISOString()
    await db.transaction(async () => {
      await db.unsafe(
        `UPDATE users
            SET name = ?,
                github_login = CASE WHEN ? = 1 THEN ? ELSE github_login END,
                avatar = CASE WHEN ? = 1 THEN ? ELSE avatar END,
                updated_at = ?
          WHERE id = ?`,
        [
          name,
          githubLogin !== undefined ? 1 : 0,
          githubLogin ?? null,
          avatar !== undefined ? 1 : 0,
          avatar ?? null,
          now,
          user.id,
        ],
      )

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
