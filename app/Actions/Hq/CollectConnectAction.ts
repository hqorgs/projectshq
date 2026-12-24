import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { first } from '../../Support/cards'
import { decryptSecret } from '../../Support/crypto'
import { digest, integrationJson as json } from '../../Support/integration'

export default new Action({
  name: 'CollectConnectAction',
  description: 'GET /api/cli/connect/{code}',
  method: 'GET',

  async handle(request) {
    const code = digest(String(request.params.code))
    return db.transaction(async () => {
      const session = await first('SELECT * FROM cli_connect_sessions WHERE code = ?', [code])
      if (!session || session.expires_at <= Date.now())
        return json({ status: 'expired' }, 410)
      if (session.status !== 'approved')
        return json({ status: session.status }, session.status === 'pending' ? 200 : 410)

      const key = decryptSecret(session.key_value)
      const readKey = decryptSecret(session.read_key_value)
      if (!key || !readKey)
        return json({ error: 'Credential delivery unavailable.' }, 503)

      const consumed = await first(`UPDATE cli_connect_sessions SET status = 'consumed', key_value = NULL, read_key_value = NULL
        WHERE code = ? AND status = 'approved' AND expires_at > ? RETURNING id`, [code, Date.now()])

      return consumed ? json({ status: 'approved', key, readKey }) : json({ status: 'consumed' }, 410)
    })
  },
})
