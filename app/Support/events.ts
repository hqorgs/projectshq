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
let nextEventId = 1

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
  const set = listenersByWorkspace.get(event.workspaceId)
  if (!set || set.size === 0)
    return
  const full: WorkspaceRealtimeEvent = { ...event, id: nextEventId++, at: new Date().toISOString() }
  for (const listener of set) {
    try {
      listener(full)
    }
    catch {}
  }
}
