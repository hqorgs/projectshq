import { createHmac } from 'node:crypto'
import { db } from '@stacksjs/database'
import { decryptSecret } from './crypto'
import type { WorkspaceRealtimeEvent } from './events'

const PRIVATE_IPV4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
]

export function validateWebhookUrl(rawUrl: string): { ok: true, url: string } | { ok: false, error: string } {
  let parsed: URL
  try {
    parsed = new URL(String(rawUrl || '').trim())
  }
  catch {
    return { ok: false, error: 'Enter a valid HTTPS webhook URL.' }
  }
  if (parsed.protocol !== 'https:')
    return { ok: false, error: 'Webhook URLs must use https://.' }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    return { ok: false, error: 'Local and internal webhook hosts are not allowed.' }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('::ffff:127.') || host.startsWith('::ffff:10.'))
    return { ok: false, error: 'Private network webhook targets are not allowed.' }
  if (PRIVATE_IPV4.some(re => re.test(host)))
    return { ok: false, error: 'Private IPv4 webhook targets are not allowed.' }
  return { ok: true, url: parsed.toString() }
}

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

export async function deliverWebhookOnce(
  hook: { id: number, url: string, secret_encrypted: string },
  eventType: string,
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean, status: string }> {
  const checked = validateWebhookUrl(hook.url)
  if (!checked.ok)
    return { ok: false, status: 'blocked_url' }
  const secret = decryptSecret(hook.secret_encrypted) || ''
  const deliveryId = crypto.randomUUID()
  const body = JSON.stringify({ id: deliveryId, event: eventType, timestamp: new Date().toISOString(), data: payload })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  let status = 'network_error'
  let ok = false
  try {
    const res = await fetcher(checked.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ProjectsHQ-Webhooks/1.0',
        'X-ProjectsHQ-Event': eventType,
        'X-ProjectsHQ-Delivery': deliveryId,
        ...(secret ? { 'X-ProjectsHQ-Signature': signWebhookPayload(secret, body) } : {}),
      },
      body,
      redirect: 'error',
      signal: controller.signal,
    })
    ok = res.ok
    status = `http_${res.status}`
  }
  catch {
    status = controller.signal.aborted ? 'timeout' : 'network_error'
  }
  finally {
    clearTimeout(timer)
  }
  try {
    await db.unsafe(
      'UPDATE workspace_webhooks SET last_delivery_status = ?, last_delivered_at = ?, updated_at = ? WHERE id = ?',
      [status, new Date().toISOString(), new Date().toISOString(), hook.id],
    )
  }
  catch {}
  return { ok, status }
}

export function dispatchWorkspaceWebhooks(event: WorkspaceRealtimeEvent): void {
  void (async () => {
    try {
      const hooks = ((await db.unsafe(
        'SELECT id, url, secret_encrypted, events_json FROM workspace_webhooks WHERE workspace_id = ? AND is_enabled = 1 LIMIT 10',
        [event.workspaceId],
      )) as unknown as Array<{ id: number, url: string, secret_encrypted: string, events_json: string }>) ?? []
      for (const hook of hooks) {
        let subscribed: string[] = []
        try {
          const parsed = JSON.parse(hook.events_json || '[]')
          if (Array.isArray(parsed))
            subscribed = parsed.map(String)
        }
        catch {}
        if (subscribed.length > 0 && !subscribed.includes('*') && !subscribed.includes(event.type))
          continue
        await deliverWebhookOnce(hook, event.type, {
          workspaceId: event.workspaceId,
          boardId: event.boardId ?? null,
          cardId: event.cardId ?? null,
          actorUserId: event.actorUserId ?? null,
          actorName: event.actorName ?? null,
          at: event.at,
        })
      }
    }
    catch {}
  })()
}
