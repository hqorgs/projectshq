import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid, rows } from '../../Support/cards'
import { credential } from '../../Support/cli-connect'
import { digest, integrationJson as json, previewUrl } from '../../Support/integration'

export default new Action({
  name: 'RecordDeploymentAction',
  description: 'POST /api/v1/integrations/deployments',
  method: 'POST',

  async handle(request) {
    const auth = await credential(request, true)
    if (!auth)
      return json({ error: 'A project write key is required.' }, 401)

    const body = await readJsonBody(request)
    if (body.projectSlug !== auth.project_slug)
      return invalid('projectSlug', 'Use the project approved for this integration.')
    if (!['development', 'preview', 'staging', 'production'].includes(body.environment))
      return invalid('environment', 'Invalid deployment environment.')
    if (!['pending', 'building', 'deploying', 'live', 'failed', 'cancelled', 'rolled_back'].includes(body.status))
      return invalid('status', 'Invalid deployment status.')
    if (body.prNumber != null && (!Number.isSafeInteger(body.prNumber) || body.prNumber <= 0))
      return invalid('prNumber', 'Expected a positive PR number.')

    let url: string | null = null
    if (body.previewUrl != null && body.previewUrl !== '') {
      const urlCheck = await checkInput<{ previewUrl: string }>({ previewUrl: body.previewUrl }, { previewUrl: 'SafeUrl:https' })
      if (!urlCheck.ok)
        return invalid('previewUrl', 'Use a valid HTTPS URL.')
      url = previewUrl(urlCheck.value.previewUrl)
      if (!url)
        return invalid('previewUrl', 'Use a valid HTTPS URL.')
    }

    const sha = String(body.commitSha ?? '').trim().toLowerCase()
    if (sha && !/^[a-f0-9]{7,64}$/.test(sha))
      return invalid('commitSha', 'Invalid commit SHA.')

    const supplied = String(request.headers.get('idempotency-key') || body.deliveryId || '').trim()
    if ((!supplied && !sha) || supplied.length > 200)
      return invalid('deliveryId', 'Supply a delivery ID or commit SHA.')

    const delivery = digest(JSON.stringify([supplied || sha, body.prNumber ?? null, body.environment, body.status]))
    const text = String(body.branch || '') + ' ' + String(body.commitMessage || '')
    const keys = [...new Set(text.toUpperCase().match(/\b(?:[A-Z0-9]{1,8}-\d+|[A-Z0-9_.-]{1,8}#\d+)\b/g) || [])]
    return db.transaction(async () => {
      const scope = [auth.workspace_id, auth.project_slug, delivery]
      const previous = await first('SELECT * FROM deployment_card_events WHERE workspace_id = ? AND project_slug = ? AND delivery_id = ?', scope)
      const matches = previous ? [] : await rows(`SELECT MIN(c.id) AS id, UPPER(c.card_key) AS issue_key FROM cards c
        JOIN boards b ON b.id = c.board_id WHERE b.workspace_id = ? AND b.is_archived = 0 AND c.is_archived = 0
        AND UPPER(c.card_key) IN (SELECT value FROM json_each(?)) GROUP BY UPPER(c.card_key) HAVING COUNT(*) = 1`,
      [auth.workspace_id, JSON.stringify(keys)])
      const event = previous ?? await first(`INSERT INTO deployment_card_events (workspace_id, project_slug, delivery_id,
        issue_keys_json, pr_number, commit_sha, environment, preview_url, status, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [...scope, JSON.stringify(matches.map(c => c.issue_key)), body.prNumber ?? null, sha, body.environment, url, body.status, new Date().toISOString()])
      for (const card of matches)
        await db.unsafe('INSERT INTO deployment_cards (event_id, card_id) VALUES (?, ?)', [event.id, card.id])
      return json({ ok: true, id: 'depcard-' + event.id, syncedAt: event.synced_at, matchedIssueKeys: JSON.parse(event.issue_keys_json),
        prNumber: event.pr_number, commitSha: event.commit_sha, environment: event.environment, previewUrl: event.preview_url, status: event.status }, previous ? 200 : 201)
    })
  },
})
