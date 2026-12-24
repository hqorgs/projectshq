import { Action } from '@stacksjs/actions/runtime'
import { first } from '../../Support/cards'
import { credential } from '../../Support/cli-connect'
import { integrationJson as json } from '../../Support/integration'

export default new Action({
  name: 'ShowUsageAction',
  description: 'GET /api/v1/usage',
  method: 'GET',

  async handle(request) {
    const auth = await credential(request)
    if (!auth)
      return json({ error: 'A project key is required.' }, 401)

    const month = new Date().toISOString().slice(0, 7)
    const boards = await first('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ? AND is_archived = 0', [auth.workspace_id])
    const deploys = await first('SELECT COUNT(*) AS n FROM deployment_card_events WHERE workspace_id = ? AND synced_at >= ?', [auth.workspace_id, month + '-01'])

    function meter(name: string, used: number, quota: string | undefined, fallback: number, period: string) {
      const limit = Number.isSafeInteger(Number(quota)) && Number(quota) >= 0 ? Number(quota) : fallback
      return { meter: name, used, limit, period, state: used >= limit ? 'limit_reached' : 'ok', upgradeUrl: 'https://hqorgs.com/?projectshq=free#bundle' }
    }

    return json({ data: [meter('boards', boards.n, process.env.PROJECTSHQ_BOARD_LIMIT, 50, 'current'),
      meter('synced_deployments', deploys.n, process.env.PROJECTSHQ_DEPLOYMENT_LIMIT, 50_000, month)] })
  },
})
