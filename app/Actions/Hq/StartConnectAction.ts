import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { readJsonBody } from '../../Support/access'
import { invalid } from '../../Support/cards'
import { approvalUrl, confirmCode, random } from '../../Support/cli-connect'
import { digest, integrationJson as json, projectPattern } from '../../Support/integration'

export default new Action({
  name: 'StartConnectAction',
  description: 'POST /api/cli/connect',
  method: 'POST',

  async handle(request) {
    const body = await readJsonBody(request)
    const code = 'phq_' + random()
    const confirm = confirmCode()
    const expires = Date.now() + 600_000
    const project = String(body.projectSlug ?? '').trim().toLowerCase()
    if (project && !projectPattern.test(project))
      return invalid('projectSlug', 'Invalid project slug.')

    const app = String(body.app || 'Stacks App').trim().slice(0, 80)
    await db.unsafe(`INSERT INTO cli_connect_sessions (code, confirm_code, app_name, status, expires_at, project_slug)
      VALUES (?, ?, ?, 'pending', ?, ?)`, [digest(code), digest(confirm), app, expires, project || null])
    return json({ code, confirmCode: confirm, approveUrl: approvalUrl(code), expiresAt: new Date(expires).toISOString() })
  },
})
