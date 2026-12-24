import { Action } from '@stacksjs/actions/runtime'
import { integrationJson as json } from '../../Support/integration'

export default new Action({
  name: 'SummaryAction',
  description: 'GET /api/v1/summary',
  method: 'GET',

  handle() {
    return json({
      service: 'projectshq',
      status: 'ok',
      capabilities: ['kanban', 'github-two-way-sync', 'infrahq-deploy-cards', 'durable-cli-connect', 'issue-key-linking'],
    })
  },
})
