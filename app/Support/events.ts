export interface WorkspaceRealtimeEvent {
  id: number
  type:
    | 'card.created'
    | 'card.updated'
    | 'card.moved'
    | 'card.deleted'
    | 'card.bulk'
    | 'comment.created'
    | 'comment.updated'
    | 'comment.deleted'
    | 'checklist.updated'
    | 'sprint.updated'
    | 'board.updated'
    | 'column.updated'
    | 'github.synced'
  workspaceId: number
  boardId?: number | null
  cardId?: number | null
  actorUserId?: number | null
  actorName?: string
  at: string
}

type Listener = (event: WorkspaceRealtimeEvent) => void

const listenersByWorkspace = new Map<number, Set<Listener>>()
const recentEventsByWorkspace = new Map<number, WorkspaceRealtimeEvent[]>()
const activeStreamsByUser = new Map<number, number>()
const activeStreamClosers = new Map<() => void, { workspaceId: number, userId: number }>()
const MAX_RECENT_EVENTS = 200
// Starting from the clock keeps every ID from before a restart below the first one after it.
const firstEventId = Date.now() * 1000
let nextEventId = firstEventId
// The newest event each workspace no longer keeps.
const forgottenThrough = new Map<number, number>()
let webhookFanout: ((event: WorkspaceRealtimeEvent) => void) | null = null

export function registerStreamCloser(closer: () => void, workspaceId: number, userId: number): () => void {
  activeStreamClosers.set(closer, { workspaceId, userId })
  return () => {
    activeStreamClosers.delete(closer)
  }
}

export function drainWorkspaceStreams(): void {
  for (const close of [...activeStreamClosers.keys()]) {
    try {
      close()
    }
    catch {}
  }
  activeStreamClosers.clear()
}

/** Someone who left a workspace stops hearing about it at once, not when their connection next drops. */
export function closeUserStreams(workspaceId: number, userId: number): void {
  for (const [close, owner] of [...activeStreamClosers]) {
    if (owner.workspaceId === workspaceId && owner.userId === userId)
      close()
  }
}

/** Whether events after this one can no longer be replayed: the server restarted, or too many have passed. */
export function hasStreamGap(workspaceId: number, lastEventId: number): boolean {
  if (!Number.isFinite(lastEventId) || lastEventId <= 0)
    return false
  return lastEventId < firstEventId - 1 || lastEventId >= nextEventId || lastEventId < (forgottenThrough.get(workspaceId) ?? 0)
}

/** Where a stream that opens now starts from. */
export function latestEventId(): number {
  return nextEventId - 1
}

export function setWorkspaceWebhookFanout(fn: ((event: WorkspaceRealtimeEvent) => void) | null): void {
  webhookFanout = fn
}

export function acquireUserStreamSlot(userId: number, maxPerUser = 5): boolean {
  const cur = activeStreamsByUser.get(userId) ?? 0
  if (cur >= maxPerUser)
    return false
  activeStreamsByUser.set(userId, cur + 1)
  return true
}

export function releaseUserStreamSlot(userId: number): void {
  const cur = activeStreamsByUser.get(userId) ?? 0
  if (cur <= 1)
    activeStreamsByUser.delete(userId)
  else
    activeStreamsByUser.set(userId, cur - 1)
}

export function getWorkspaceEventsSince(workspaceId: number, lastEventId: number): WorkspaceRealtimeEvent[] {
  if (!Number.isFinite(lastEventId) || lastEventId <= 0)
    return []
  const ring = recentEventsByWorkspace.get(workspaceId)
  if (!ring || ring.length === 0 || ring[ring.length - 1]!.id <= lastEventId)
    return []
  return ring.filter(ev => ev.id > lastEventId)
}

export function subscribeWorkspaceEvents(workspaceId: number, listener: Listener): () => void {
  let set = listenersByWorkspace.get(workspaceId)
  if (!set) {
    set = new Set<Listener>()
    listenersByWorkspace.set(workspaceId, set)
  }
  set.add(listener)
  return () => {
    const cur = listenersByWorkspace.get(workspaceId)
    if (!cur)
      return
    cur.delete(listener)
    if (cur.size === 0)
      listenersByWorkspace.delete(workspaceId)
  }
}

export function publishWorkspaceEvent(event: Omit<WorkspaceRealtimeEvent, 'id' | 'at'>): void {
  if (!Number.isFinite(event.workspaceId) || event.workspaceId <= 0)
    return
  const full: WorkspaceRealtimeEvent = { ...event, id: nextEventId++, at: new Date().toISOString() }
  let ring = recentEventsByWorkspace.get(event.workspaceId)
  if (!ring) {
    ring = []
    recentEventsByWorkspace.set(event.workspaceId, ring)
  }
  ring.push(full)
  if (ring.length > MAX_RECENT_EVENTS)
    forgottenThrough.set(event.workspaceId, ring.splice(0, ring.length - MAX_RECENT_EVENTS).at(-1)!.id)

  if (webhookFanout) {
    try {
      webhookFanout(full)
    }
    catch {}
  }

  const set = listenersByWorkspace.get(event.workspaceId)
  if (!set || set.size === 0)
    return
  for (const listener of set) {
    try {
      listener(full)
    }
    catch {}
  }
}
