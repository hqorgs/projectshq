import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import process from 'node:process'
import { verifyGitHubWebhookSignature } from '../../Services/GitHub/client'
import { processGitHubWebhook } from '../../Services/GitHub/sync'
import { jsonResponse } from '../../Support/access'
import { first, rows } from '../../Support/cards'
import { decryptSecret } from '../../Support/crypto'

export default new Action({
  name: 'ReceiveWebhookAction',
  description: 'POST /webhooks/github',
  method: 'POST',

  async handle(request) {
    const signature = request.headers.get('x-hub-signature-256')
    if (!signature)
      return jsonResponse({ error: 'Signature required.' }, 401)

    const bytes = new Uint8Array(await request.arrayBuffer?.() ?? new ArrayBuffer(0))
    let payload: Record<string, any>

    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    }
    catch {
      return jsonResponse({ error: 'Invalid JSON payload' }, 400)
    }

    const repoId = String(payload?.repository?.id || '')
    const fullName = String(payload?.repository?.full_name || '')
    const connections = await rows<{ id: number, webhook_secret: string | null }>(`SELECT DISTINCT c.id, c.webhook_secret
      FROM github_connections c JOIN github_repos r ON r.connection_id = c.id
      WHERE r.sync_enabled = 1 AND r.is_archived = 0 AND
        (r.github_repo_id = ? OR (? = '' AND r.full_name = ? COLLATE NOCASE))`, [repoId, repoId, fullName])
    const ids = connections.filter((conn) => {
      const secret = conn.webhook_secret ? decryptSecret(conn.webhook_secret)
        : connections.length === 1 ? process.env.GITHUB_WEBHOOK_SECRET || '' : ''
      return verifyGitHubWebhookSignature(secret, bytes, signature)
    }).map(c => c.id)
    if (!ids.length)
      return jsonResponse({ error: 'No matching signature.' }, 401)

    const eventName = request.headers.get('x-github-event') || ''
    if (eventName === 'ping')
      return jsonResponse({ ok: true, event: 'ping' })

    const deliveryId = (request.headers.get('x-github-delivery') || '').trim().slice(0, 120)
    const now = new Date().toISOString()

    if (deliveryId) {
      try {
        const inserted = await first<{ id: number }>(
          // GitHub sends a failed delivery again under the same ID. Only one that worked is a duplicate.
          `INSERT INTO github_webhook_deliveries (connection_id, delivery_id, event_type, repo_full_name, status, received_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(delivery_id) DO UPDATE SET status = excluded.status, error = NULL, received_at = excluded.received_at
           WHERE github_webhook_deliveries.status = 'error' RETURNING id`,
          [ids[0] ?? null, deliveryId, eventName || 'unknown', fullName || null, 'received', now],
        )
        if (!inserted)
          return jsonResponse({ ok: true, duplicate: true, delivery_id: deliveryId })
      }
      catch {}
    }

    try {
      const result = await processGitHubWebhook(eventName, payload, ids)

      if (deliveryId) {
        try {
          await db.unsafe(
            'UPDATE github_webhook_deliveries SET status = ?, processed_at = ? WHERE delivery_id = ?',
            [result.handled ? 'processed' : 'ignored', new Date().toISOString(), deliveryId],
          )
        }
        catch {}
      }

      return jsonResponse({ ok: true, ...result })
    }
    catch (err) {
      if (deliveryId) {
        try {
          await db.unsafe(
            'UPDATE github_webhook_deliveries SET status = ?, error = ?, processed_at = ? WHERE delivery_id = ?',
            ['error', err instanceof Error ? err.message.slice(0, 500) : 'webhook_error', new Date().toISOString(), deliveryId],
          )
        }
        catch {}
      }

      throw err
    }
  },
})
