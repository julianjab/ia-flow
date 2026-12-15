import { describe, expect, it } from 'bun:test'
import {
  createEvent,
  ExecutionStore,
  InMemoryExecutionRepository,
  InMemoryExecutionStore,
  scopeExecutionKey,
} from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { createBoards } from '../board/createBoards.js'
import { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import {
  DEFAULT_WORKING_MARKER,
  type ScheduleTimer,
  taskOfKey,
  trackWorking,
} from './workingMarker.js'

const SCOPE = { projectId: 'p1', repo: 'acme/subscriptions', issue: 'acme/subscriptions#7' }
const KEY = scopeExecutionKey(createEvent('x', {}, { scope: SCOPE })) as string
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

/** GitHub de mentira: registra qué mutation se hizo con qué campo. */
function github() {
  const writes: string[] = []
  const client = {
    graphql: async (query: string, variables: Record<string, unknown>) => {
      if (query.includes('projectItems')) {
        return {
          repository: {
            issue: {
              projectItems: {
                nodes: [
                  { id: 'ITEM', project: { id: 'P', number: 119, owner: { login: 'acme' } } },
                ],
              },
            },
          },
        }
      }
      if (query.includes('fields(')) {
        return {
          node: {
            fields: {
              nodes: [{ id: 'F_W', name: 'Working', options: [{ id: 'O_YES', name: 'Yes' }] }],
            },
          },
        }
      }
      writes.push(
        query.includes('clearProjectV2')
          ? `clear ${variables.fieldId}`
          : `set ${variables.optionId}`,
      )
      return {}
    },
  } as unknown as GithubClient
  return { client, writes }
}

/** Un reloj a mano: lo programado corre recién con `fire()`. */
function timers() {
  const due = new Map<number, () => void>()
  let next = 0
  const schedule: ScheduleTimer = (run) => {
    const id = next++
    due.set(id, run)
    return () => due.delete(id)
  }
  const fire = () => {
    const runs = [...due.values()]
    due.clear()
    for (const run of runs) run()
  }
  return { schedule, fire, pending: () => due.size }
}

const project = (workingMarker: ProjectConfig['workingMarker']) =>
  ({ id: 'p1', board: { owner: 'acme', number: 119 }, workingMarker }) as ProjectConfig

describe('workingMarker', () => {
  it('reads the task out of the execution key', () => {
    expect(taskOfKey(KEY)).toEqual({
      projectId: 'p1',
      owner: 'acme',
      repo: 'subscriptions',
      number: 7,
    })
    expect(taskOfKey('no-json')).toBeUndefined()
  })

  it('a task that is only a PR has no card to mark', () => {
    const pr = JSON.stringify([
      ['projectId', 'p1'],
      ['repo', 'acme/subscriptions'],
      ['issue', 'acme/subscriptions#12'],
      ['kind', 'pr'],
    ])
    expect(taskOfKey(pr)).toBeUndefined()
  })

  it('marks the card once the execution has run for a while and clears it when it closes, in order', async () => {
    const store = new InMemoryExecutionStore()
    const { client, writes } = github()
    const lines: string[] = []
    const clock = timers()
    const p1 = project(DEFAULT_WORKING_MARKER)
    trackWorking(
      store,
      () => [p1],
      client,
      createBoards(new ProjectRegistry([p1]), client),
      (line) => lines.push(line),
      {
        schedule: clock.schedule,
      },
    )

    const execution = await store.start({ key: KEY, pipelineId: 'build' })
    await execution.run(async () => {
      clock.fire()
      await tick()
    })
    await tick()

    expect(writes).toEqual(['set O_YES', 'clear F_W'])
    expect(lines).toEqual([
      '[working] acme/subscriptions#7: Yes (running)',
      '[working] acme/subscriptions#7: ∅ (done)',
    ])
  })

  it('marks the card of a project of an App installation with the client of that installation', async () => {
    const store = new InMemoryExecutionStore()
    const runner = github()
    const own = github()
    const clock = timers()
    const p1 = { ...project(DEFAULT_WORKING_MARKER), installationId: 42 }
    trackWorking(
      store,
      () => [p1],
      (candidate) => (candidate.installationId === 42 ? own.client : runner.client),
      createBoards(new ProjectRegistry([p1]), runner.client, undefined, () => own.client),
      () => undefined,
      { schedule: clock.schedule },
    )

    const execution = await store.start({ key: KEY, pipelineId: 'build' })
    await execution.run(async () => {
      clock.fire()
      await tick()
    })
    await tick()

    expect(own.writes).toEqual(['set O_YES', 'clear F_W'])
    expect(runner.writes).toEqual([])
  })

  it('does nothing when the project turns the marker off (workingMarker: null)', async () => {
    const store = new InMemoryExecutionStore()
    const { client, writes } = github()
    const p1 = project(null)
    trackWorking(
      store,
      () => [p1],
      client,
      createBoards(new ProjectRegistry([p1]), client),
      () => {},
      { delayMs: 0 },
    )
    const execution = await store.start({ key: KEY, pipelineId: 'build' })
    await execution.run(async () => tick())
    await tick()
    expect(writes).toEqual([])
  })

  it('a short execution that closes before the delay writes nothing', async () => {
    const store = new InMemoryExecutionStore()
    const { client, writes } = github()
    const clock = timers()
    const p1 = project(DEFAULT_WORKING_MARKER)
    trackWorking(
      store,
      () => [p1],
      client,
      createBoards(new ProjectRegistry([p1]), client),
      () => {},
      {
        schedule: clock.schedule,
      },
    )

    const execution = await store.start({ key: KEY, pipelineId: 'epic-child-review' })
    await execution.run(async () => undefined)
    clock.fire()
    await tick()

    expect(writes).toEqual([])
    expect(clock.pending()).toBe(0)
  })

  it('clears the marker of an execution recovered after a restart, which this process never marked', async () => {
    const repository = new InMemoryExecutionRepository()
    const before = new ExecutionStore({ repository })
    await before.start({ key: KEY, pipelineId: 'build' })
    // El proceso muere con la corrida en curso (sin progreso guardado): al reiniciar cierra `failed`.
    const { client, writes } = github()
    const p1 = project(DEFAULT_WORKING_MARKER)
    const after = new ExecutionStore({ repository })
    trackWorking(
      after,
      () => [p1],
      client,
      createBoards(new ProjectRegistry([p1]), client),
      () => {},
      {
        schedule: timers().schedule,
      },
    )
    await tick()

    expect(writes).toEqual(['clear F_W'])
  })

  it('a failed write is logged, not thrown into the run', async () => {
    const store = new InMemoryExecutionStore()
    const lines: string[] = []
    const failing = {
      graphql: async () => {
        throw new Error('401')
      },
    } as unknown as GithubClient
    const p1 = project(DEFAULT_WORKING_MARKER)
    trackWorking(
      store,
      () => [p1],
      failing,
      createBoards(new ProjectRegistry([p1]), failing),
      (line) => lines.push(line),
      {
        delayMs: 0,
      },
    )
    const execution = await store.start({ key: KEY, pipelineId: 'build' })
    await execution.run(async () => tick())
    await tick()
    expect(lines[0]).toContain('no se pudo marcar — 401')
  })
})
