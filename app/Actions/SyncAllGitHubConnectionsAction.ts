import { Action } from '@stacksjs/actions'
import { syncDueConnections } from '../Services/GitHub/sync'

export default new Action({
  name: 'SyncAllGitHubConnectionsAction',
  description: 'Sync GitHub repositories whose configured interval has elapsed.',
  method: 'POST',

  async handle() {
    return syncDueConnections()
  },
})
