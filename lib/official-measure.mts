export const progressStates = ['done', 'active', 'pending', 'blocked'];
/** Weighted shares and leaf counts by displayed status. */
export type ProgressParts = Record<
  (typeof progressStates)[number],
  { fraction: number; leaves: number; titles: string[] }
>

/** Weighted completion and an optional Client-only visual breakdown. */
interface Measure {
  progress: number
  remaining: number | null
  status: Task['status']
  parts?: ProgressParts
}

function emptyParts() {
  return {
    done: { fraction: 0, leaves: 0, titles: [] },
    active: { fraction: 0, leaves: 0, titles: [] },
    pending: { fraction: 0, leaves: 0, titles: [] },
    blocked: { fraction: 0, leaves: 0, titles: [] },
  }
}

function remainderState(status) {
  return status === 'active' || status === 'blocked' ? status : 'pending'
}


export function measureAll(tasks, withParts = false) {
  const children = new Map<Task['id'] | null, Task[]>()
  for (const task of tasks) {
    if (task.status === 'retired') continue
    const siblings = children.get(task.parent)
    if (siblings === undefined) children.set(task.parent, [task])
    else siblings.push(task)
  }
  const result = new Map<Task['id'] | null, Measure>()
  const visit = (id: Task['id'] | null, mode: Task['mode']): Measure | undefined => {
    const rows = children.get(id)
    if (rows === undefined) return undefined
    const values = rows.map((task) => {
      const value = visit(task.id, task.mode) ?? {
        progress: task.status === 'done' ? 1 : task.done[0] / task.done[1],
        remaining: task.status === 'done' ? 0 : task.remaining,
        status: task.status,
      }
      if (withParts && value.parts === undefined) {
        value.parts = emptyParts()
        value.parts.done.fraction = value.progress
        value.parts[remainderState(value.status)].fraction = 1 - value.progress
        const part = value.parts[value.status === 'done' ? 'done' : remainderState(value.status)]
        part.leaves = 1
        part.titles = [task.title]
      }
      result.set(task.id, value)
      return { task, value }
    })
    const largest = Math.max(...rows.map(task => task.timeShare))
    const total = values.reduce((sum, { task }) => sum + task.timeShare / largest, 0)
    const states = values.map(({ value }) => value.status)
    const status = states.every(state => state === 'done')
      ? 'done'
      : states.includes('active')
        ? 'active'
        : states.includes('blocked')
          ? 'blocked'
          : states.includes('paused')
            ? 'paused'
            : 'pending'
    const durations = values.map(({ value }) => value.remaining ?? 0)
    const value: Measure = {
      progress:
        status === 'done'
          ? 1
          : Math.min(
            0.9999,
            values.reduce(
              (sum, { task, value: item }) => sum + (task.timeShare / largest) * item.progress,
              0,
            ) / total,
          ),
      remaining: values.some(({ value: item }) => item.remaining === null)
        ? null
        : mode === 'parallel'
          ? Math.max(...durations)
          : durations.reduce((sum, duration) => sum + duration, 0),
      status,
    }
    if (withParts) {
      const parts = emptyParts()
      for (const { task, value: item } of values) {
        // Every child is measured with parts when withParts is set.
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const childParts = item.parts!
        for (const state of progressStates) {
          const part = childParts[state]
          parts[state].fraction += (task.timeShare / largest / total) * part.fraction
          parts[state].leaves += part.leaves
          // Six titles suffice for a complete small list or a five-item preview plus ellipsis.
          parts[state].titles.push(...part.titles.slice(0, 6 - parts[state].titles.length))
        }
      }
      // Match the existing completion cap without losing the remaining work's proportions.
      parts.done.fraction = value.progress
      const rest = parts.active.fraction + parts.pending.fraction + parts.blocked.fraction
      for (const state of ['active', 'pending', 'blocked'] as const)
        parts[state].fraction = rest === 0 ? 0 : (parts[state].fraction / rest) * (1 - value.progress)
      if (rest === 0) parts[remainderState(status)].fraction = 1 - value.progress
      value.parts = parts
    }
    result.set(id, value)
    return value
  }
  visit(null, 'serial')
  return result
}
