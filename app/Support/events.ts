export interface WorkspaceRealtimeEvent {
  type: 'card.created' | 'card.updated' | 'card.moved' | 'card.deleted' | 'card.bulk' | 'comment.created' | 'comment.updated' | 'comment.deleted' | 'sprint.updated' | 'github.synced'
  workspaceId: number
  boardId?: number | null
  cardId?: number | null
  actorName?: string
  at: string
}

type Listener = (event: WorkspaceRealtimeEvent) => void

const listenersByWorkspace = new Map<number, Set<Listener>>()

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

export function publishWorkspaceEvent(event: Omit<WorkspaceRealtimeEvent, 'at'>): void {
  const set = listenersByWorkspace.get(event.workspaceId)
  if (!set || set.size === 0)
    return
  const full: WorkspaceRealtimeEvent = { ...event, at: new Date().toISOString() }
  for (const listener of set) {
    try {
      listener(full)
    }
    catch {}
  }
}
