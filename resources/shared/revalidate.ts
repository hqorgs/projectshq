// The API marks what clients poll with an ETag. Keeping the last answer beside its
// tag means one that has not changed costs an empty 304, and comes back as the very
// same object, so the signals holding it do not redraw anything.
const KEPT_ANSWERS = 120

export interface KeptAnswer {
  etag: string
  data: unknown
}

export class KeptAnswers {
  private answers = new Map<string, KeptAnswer>()

  get(key: string): KeptAnswer | undefined {
    return this.answers.get(key)
  }

  keep(key: string, etag: string | null | undefined, data: unknown): void {
    this.answers.delete(key)
    if (!etag)
      return
    this.answers.set(key, { etag, data })
    if (this.answers.size > KEPT_ANSWERS)
      this.answers.delete(this.answers.keys().next().value!)
  }

  /** Drop every answer whose key starts with `prefix`, when an account is signed out. */
  forget(prefix: string): void {
    for (const key of this.answers.keys()) {
      if (key.startsWith(prefix))
        this.answers.delete(key)
    }
  }
}

/** The list already on screen when `next` holds exactly the same items, else `next`. */
export function sameList<T>(current: T[], next: T[]): T[] {
  return current.length === next.length && current.every((item, index) => item === next[index]) ? current : next
}

/**
 * Run once a burst has gone quiet, but never later than `maxWait` after it began,
 * so a busy team or a long GitHub sync cannot hold updates back for as long as it lasts.
 */
export function coalesce<T>(run: (burst: T[]) => void, quiet = 450, maxWait = 2000) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let since = 0
  let burst: T[] = []
  const cancel = () => {
    if (timer)
      clearTimeout(timer)
    timer = null
    burst = []
  }
  return {
    cancel,
    push(item: T): void {
      const now = Date.now()
      if (timer)
        clearTimeout(timer)
      else
        since = now
      burst.push(item)
      timer = setTimeout(() => {
        const items = burst
        timer = null
        burst = []
        run(items)
      }, Math.max(0, Math.min(quiet, since + maxWait - now)))
    },
  }
}
