import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { db } from '@stacksjs/database'
import { decryptSecret } from './crypto'
import type { WorkspaceRealtimeEvent } from './events'

export const MAX_WORKSPACE_WEBHOOKS = 10

export const ALLOWED_WEBHOOK_EVENTS = new Set<string>([
  '*',
  'card.created',
  'card.updated',
  'card.moved',
  'card.deleted',
  'card.bulk',
  'comment.created',
  'comment.updated',
  'comment.deleted',
  'board.updated',
  'column.updated',
  'checklist.updated',
  'sprint.updated',
  'github.synced',
  'webhook.test',
])

export function sanitizeWebhookEvents(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0)
    return ['*']
  const filtered = [...new Set(raw.map(v => String(v || '').trim()).filter(v => ALLOWED_WEBHOOK_EVENTS.has(v)))].slice(0, 20)
  return filtered.length ? filtered : ['*']
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255))
    return true
  const [a, b] = parts as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127)
    return true
  if (a === 169 && b === 254)
    return true
  if (a === 172 && b >= 16 && b <= 31)
    return true
  if (a === 192 && b === 168)
    return true
  if (a === 100 && b >= 64 && b <= 127)
    return true
  if (a === 192 && b === 0)
    return true
  if (a === 198 && (b === 18 || b === 19))
    return true
  if (a >= 224)
    return true
  return false
}

function decodeIpv4MappedIpv6(host: string): string | null {
  const lower = host.toLowerCase()
  // ::ffff:127.0.0.1 is the mapped form, ::127.0.0.1 the older compatible one.
  const tail = lower.startsWith('::ffff:') ? lower.slice(7) : lower.startsWith('::') ? lower.slice(2) : ''
  if (isIP(tail) === 4)
    return tail
  const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (!hexMatch)
    return null
  const hi = Number.parseInt(hexMatch[1]!, 16)
  const lo = Number.parseInt(hexMatch[2]!, 16)
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] || ''
  const version = isIP(ip)
  if (version === 4)
    return isPrivateIpv4(ip)
  if (version === 6) {
    const mappedV4 = decodeIpv4MappedIpv6(ip)
    if (mappedV4)
      return isPrivateIpv4(mappedV4)
    if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1')
      return true
    if (ip.startsWith('fc') || ip.startsWith('fd'))
      return true
    // Link-local, and the site-local range it replaced.
    if (/^fe[89a-f][0-9a-f]:/i.test(ip) || /^fe[89a-f][0-9a-f]$/i.test(ip))
      return true
    if (ip.startsWith('ff'))
      return true
    if (ip.startsWith('64:ff9b:'))
      return true
    if (ip.startsWith('2001:db8:'))
      return true
    // 6to4 and Teredo carry an IPv4 address inside, which can be a private one.
    if (ip.startsWith('2002:') || ip.startsWith('2001:0:') || ip.startsWith('2001::'))
      return true
    return false
  }
  return false
}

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
  if (parsed.username || parsed.password)
    return { ok: false, error: 'Webhook URLs must not include embedded credentials.' }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    return { ok: false, error: 'Local and internal webhook hosts are not allowed.' }
  if (isBlockedIpAddress(host))
    return { ok: false, error: 'Private network webhook targets are not allowed.' }
  return { ok: true, url: parsed.toString() }
}

export async function assertSafeResolvedHost(
  hostname: string,
  resolver: (host: string) => Promise<Array<{ address: string }>> = host => lookup(host, { all: true }),
): Promise<boolean> {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(clean))
    return !isBlockedIpAddress(clean)
  try {
    const records = await resolver(clean)
    if (!records.length)
      return false
    return records.every(r => !isBlockedIpAddress(r.address))
  }
  catch {
    return false
  }
}

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

const inFlightDeliveries = new Set<Promise<unknown>>()

export async function drainWorkspaceWebhooks(timeoutMs = 3000): Promise<void> {
  if (!inFlightDeliveries.size)
    return
  await Promise.race([
    Promise.allSettled([...inFlightDeliveries]),
    new Promise(resolve => setTimeout(resolve, timeoutMs)),
  ])
}

export async function deliverWebhookOnce(
  hook: { id: number, workspace_id?: number, url: string, secret_encrypted: string },
  eventType: string,
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  options?: { resolver?: (host: string) => Promise<Array<{ address: string }>>, skipDnsCheck?: boolean },
): Promise<{ ok: boolean, status: string }> {
  const workspaceId = Number(hook.workspace_id ?? payload.workspaceId ?? 0)
  const recordAudit = async (auditStatus: string, httpStatus: number | null = null, errText: string | null = null) => {
    try {
      await db.unsafe(
        'INSERT INTO workspace_webhook_deliveries (webhook_id, workspace_id, event_type, status, http_status, error, delivered_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [hook.id, workspaceId, eventType, auditStatus, httpStatus, errText, new Date().toISOString()],
      )
    }
    catch {}
  }
  const checked = validateWebhookUrl(hook.url)
  if (!checked.ok) {
    await recordAudit('blocked_url', null, checked.error)
    return { ok: false, status: 'blocked_url' }
  }
  if (!options?.skipDnsCheck) {
    const parsedHost = new URL(checked.url).hostname
    const safeDns = await assertSafeResolvedHost(parsedHost, options?.resolver)
    if (!safeDns) {
      try {
        await db.unsafe(
          'UPDATE workspace_webhooks SET last_delivery_status = ?, last_delivered_at = ?, updated_at = ? WHERE id = ?',
          ['blocked_dns', new Date().toISOString(), new Date().toISOString(), hook.id],
        )
      }
      catch {}
      await recordAudit('blocked_dns', null, 'Resolved IP address is blocked.')
      return { ok: false, status: 'blocked_dns' }
    }
  }
  const secret = decryptSecret(hook.secret_encrypted) || ''
  const deliveryId = crypto.randomUUID()
  const body = JSON.stringify({ id: deliveryId, event: eventType, timestamp: new Date().toISOString(), data: payload })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  let status = 'network_error'
  let httpStatus: number | null = null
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
    httpStatus = res.status
    status = `http_${res.status}`
    await res.body?.cancel().catch(() => {})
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
  await recordAudit(status, httpStatus, ok ? null : status)
  return { ok, status }
}

interface CachedHook {
  id: number
  workspace_id: number
  url: string
  secret_encrypted: string
  subscribed: Set<string>
}

const WEBHOOK_CACHE_TTL_MS = 15_000
const webhookCache = new Map<number, { hooks: CachedHook[], expiresAt: number }>()

export function invalidateWorkspaceWebhookCache(workspaceId?: number): void {
  if (workspaceId == null)
    webhookCache.clear()
  else
    webhookCache.delete(workspaceId)
}

async function getEnabledWorkspaceHooks(workspaceId: number): Promise<CachedHook[]> {
  const now = Date.now()
  const cached = webhookCache.get(workspaceId)
  if (cached && cached.expiresAt > now)
    return cached.hooks
  const raw = ((await db.unsafe(
    'SELECT id, workspace_id, url, secret_encrypted, events_json FROM workspace_webhooks WHERE workspace_id = ? AND is_enabled = 1 LIMIT ?',
    [workspaceId, MAX_WORKSPACE_WEBHOOKS],
  )) as unknown as Array<{ id: number, workspace_id: number, url: string, secret_encrypted: string, events_json: string }>) ?? []
  const hooks: CachedHook[] = raw.map((hook) => {
    const subscribed = new Set<string>()
    try {
      const parsed = JSON.parse(hook.events_json || '[]')
      if (Array.isArray(parsed)) {
        for (const ev of parsed)
          subscribed.add(String(ev))
      }
    }
    catch {}
    return {
      id: hook.id,
      workspace_id: hook.workspace_id,
      url: hook.url,
      secret_encrypted: hook.secret_encrypted,
      subscribed,
    }
  })
  webhookCache.set(workspaceId, { hooks, expiresAt: now + WEBHOOK_CACHE_TTL_MS })
  return hooks
}

export function dispatchWorkspaceWebhooks(event: WorkspaceRealtimeEvent): void {
  const cached = webhookCache.get(event.workspaceId)
  if (cached && cached.expiresAt > Date.now() && cached.hooks.length === 0)
    return
  const job = (async () => {
    try {
      const hooks = await getEnabledWorkspaceHooks(event.workspaceId)
      if (!hooks.length)
        return
      const matching = hooks.filter(hook => hook.subscribed.size === 0 || hook.subscribed.has('*') || hook.subscribed.has(event.type))
      if (!matching.length)
        return
      const data = {
        workspaceId: event.workspaceId,
        boardId: event.boardId ?? null,
        cardId: event.cardId ?? null,
        actorUserId: event.actorUserId ?? null,
        actorName: event.actorName ?? null,
        at: event.at,
      }
      await Promise.allSettled(matching.map(hook => deliverWebhookOnce(hook, event.type, data)))
    }
    catch {}
  })()
  inFlightDeliveries.add(job)
  void job.finally(() => inFlightDeliveries.delete(job))
}
