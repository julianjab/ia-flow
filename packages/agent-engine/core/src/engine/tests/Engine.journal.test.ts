import { describe, expect, it, vi } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry, type ProviderRunContext } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { NoteStep, type StepNote } from '../../pipeline/actions/NoteStep.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import type { DispatchJournal, DispatchRecord, NoteAuthor } from '../DispatchJournal.js'
import { Engine } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const noop = () => new FunctionAction({ fn: () => undefined })
const pipeline = (id: string, extra: Partial<ConstructorParameters<typeof Pipeline>[0]> = {}) =>
  new Pipeline({ id, on: ['build'], do: [noop()], ...extra })

function recording(): DispatchJournal & { entries: DispatchRecord[] } {
  const entries: DispatchRecord[] = []
  return { entries, record: (entry) => entries.push(entry) }
}

describe('Engine dispatch journal', () => {
  it('records what each listening pipeline did: ran, mismatch, lost to an exclusive', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource(
        [
          pipeline('first', { position: 0 }),
          pipeline('exclusive', { position: 1, exclusive: true }),
          pipeline('later', { position: 2 }),
          pipeline('off', { enabled: false }),
          pipeline('other-type', { on: ['label'] }),
        ],
        { id: 'proj' },
      ),
      dispatchJournal: journal,
    })
    const event = createEvent('build', {})

    expect(await engine.dispatch(event)).toBe('dispatched')

    // Dos anotaciones del mismo evento: la prevista, apenas hay plan, y la final.
    expect(journal.entries).toHaveLength(2)
    expect(journal.entries[0]?.outcome).toBe('dispatched')
    const entry = journal.entries.at(-1)
    expect(entry?.event).toBe(event)
    expect(entry?.outcome).toBe('dispatched')
    expect(entry?.executionId).toBeUndefined()
    // La que escucha otro tipo no aparece: sería ruido.
    expect(entry?.decisions).toEqual([
      { pipelineId: 'first', sourceId: 'proj', verdict: 'ran' },
      { pipelineId: 'exclusive', sourceId: 'proj', verdict: 'ran' },
      {
        pipelineId: 'later',
        sourceId: 'proj',
        verdict: 'lost_to_exclusive',
        reason: 'la tapa la exclusive "exclusive"',
      },
      { pipelineId: 'off', sourceId: 'proj', verdict: 'mismatch', reason: 'deshabilitada' },
    ])
  })

  it('a source without id records an empty sourceId, and a when that fails is a mismatch', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        pipeline('gated', {
          when: Condition.fromRows([{ field: 'ready', op: 'eq', value: true }]),
        }),
      ]),
      dispatchJournal: journal,
    })

    expect(await engine.dispatch(createEvent('build', { ready: false }))).toBe('skipped')
    const decision = journal.entries[0]?.decisions[0]
    expect(decision).toMatchObject({ pipelineId: 'gated', sourceId: '', verdict: 'mismatch' })
    expect(decision?.reason).toBeTruthy()
  })

  it('records an event dropped by maxEventDepth as skipped, with no decisions', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([pipeline('a')]),
      maxEventDepth: 1,
      dispatchJournal: journal,
    })

    expect(await engine.dispatch(createEvent('build', {}, { depth: 1 }))).toBe('skipped')
    expect(journal.entries).toEqual([
      expect.objectContaining({ outcome: 'skipped', decisions: [] }),
    ])
  })

  it('records a dispatch that throws as error, with the message, and rethrows', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'boom',
          on: ['build'],
          do: [
            new FunctionAction({
              fn: () => {
                throw new Error('kaput')
              },
            }),
          ],
        }),
      ]),
      dispatchJournal: journal,
    })

    await expect(engine.dispatch(createEvent('build', {}))).rejects.toThrow(/failed/)
    expect(journal.entries).toHaveLength(2)
    const last = journal.entries.at(-1)
    expect(last?.outcome).toBe('error')
    expect(last?.error).toContain('kaput')
    expect(last?.decisions).toEqual([{ pipelineId: 'boom', sourceId: '', verdict: 'ran' }])
  })

  it('records an error from reading the rules, with no decisions', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: {
        list: () => {
          throw new Error('yaml roto')
        },
      },
      dispatchJournal: journal,
    })

    await expect(engine.dispatch(createEvent('build', {}))).rejects.toThrow('yaml roto')
    expect(journal.entries[0]).toMatchObject({
      outcome: 'error',
      error: 'yaml roto',
      decisions: [],
    })
  })

  it('a journal that throws never breaks the dispatch', async () => {
    const ran: string[] = []
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'a',
          on: ['build'],
          do: [new FunctionAction({ fn: () => ran.push('a') })],
        }),
      ]),
      dispatchJournal: {
        record: () => {
          throw new Error('disco lleno')
        },
      },
    })

    expect(await engine.dispatch(createEvent('build', {}))).toBe('dispatched')
    expect(ran).toEqual(['a'])
  })

  it('stamps the execution the event opened, and the one it was injected into', async () => {
    const journal = recording()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let started!: () => void
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    const registry = new ProviderRegistry().register({
      id: 'fake',
      run: async (ctx: ProviderRunContext) => {
        started()
        await gate
        await ctx.inbox?.()
        return { outcome: 'success' }
      },
    })
    const implementer = new Agent(
      { id: 'implementer', provider: 'fake', prompt: 'p', injects: [{ on: ['issue_comment'] }] },
      registry,
    )
    const store = new InMemoryExecutionStore()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'build', on: ['build'], do: [implementer] }),
      ]),
      executions: store,
      dispatchJournal: journal,
    })
    const scope = { projectId: 'p', issue: 'o/r#1' }

    const buildEvent = createEvent('build', {}, { scope })
    const build = engine.dispatch(buildEvent)
    await running
    // Mientras el agente corre, el evento ya está anotado con lo previsto.
    expect(journal.entries.at(-1)).toMatchObject({ event: buildEvent, outcome: 'dispatched' })
    const executionId = store.current(
      JSON.stringify([
        ['issue', 'o/r#1'],
        ['projectId', 'p'],
      ]),
    )?.id
    expect(executionId).toBeTruthy()

    const commentEvent = createEvent('issue_comment', {}, { scope })
    expect(await engine.dispatch(commentEvent)).toBe('injected')
    release()
    expect(await build).toBe('dispatched')

    const lastOf = (event: unknown) =>
      journal.entries.filter((entry) => entry.event === event).at(-1)
    const comment = lastOf(commentEvent)
    const opened = lastOf(buildEvent)
    expect(comment).toMatchObject({ outcome: 'injected', executionId, decisions: [] })
    // La ejecución ya cerró cuando el despacho termina: igual queda la que abrió.
    expect(opened).toMatchObject({ outcome: 'dispatched', executionId })
  })

  it('explain gives the same decisions without running or recording anything', async () => {
    const journal = recording()
    const ran: string[] = []
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'a',
          on: ['build'],
          do: [new FunctionAction({ fn: () => ran.push('a') })],
        }),
        pipeline('off', { enabled: false }),
      ]),
      dispatchJournal: journal,
    })

    expect(await engine.explain(createEvent('build', {}))).toEqual([
      { pipelineId: 'a', sourceId: '', verdict: 'ran' },
      { pipelineId: 'off', sourceId: '', verdict: 'mismatch', reason: 'deshabilitada' },
    ])
    expect(ran).toEqual([])
    expect(journal.entries).toEqual([])
  })

  describe('dedupeKey', () => {
    /** Un journal que recuerda las claves de lo despachado, como el de SQLite: una fila por
     *  evento, con lo último que se anotó. */
    function deduping(): DispatchJournal & { entries: DispatchRecord[] } {
      const entries: DispatchRecord[] = []
      const last = new Map<string, DispatchRecord>()
      return {
        entries,
        record: (entry) => {
          entries.push(entry)
          last.set(entry.event.id, entry)
        },
        dispatched: (key) =>
          [...last.values()].some(
            (entry) =>
              entry.event.dedupeKey === key &&
              entry.outcome !== 'duplicate' &&
              entry.outcome !== 'error',
          ),
      }
    }

    function counting(journal: DispatchJournal, wait?: Promise<void>) {
      const ran: string[] = []
      const engine = new Engine({
        bus: new EventBus(),
        pipelines: new StaticPipelineSource([
          new Pipeline({
            id: 'a',
            on: ['build'],
            do: [
              new FunctionAction({
                fn: async () => {
                  await wait
                  ran.push('a')
                },
              }),
            ],
          }),
          pipeline('other', { on: ['deploy'] }),
        ]),
        dispatchJournal: journal,
      })
      return { engine, ran }
    }

    it('records a retry with an already dispatched key as duplicate and runs nothing', async () => {
      const journal = deduping()
      const { engine, ran } = counting(journal)

      expect(await engine.dispatch(createEvent('build', {}, { dedupeKey: 'github:d-1' }))).toBe(
        'dispatched',
      )
      const retry = createEvent('build', {}, { dedupeKey: 'github:d-1' })
      expect(await engine.dispatch(retry)).toBe('duplicate')

      expect(ran).toEqual(['a'])
      expect(journal.entries.at(-1)).toEqual({
        event: retry,
        outcome: 'duplicate',
        // Sólo las que escuchan el tipo, como en un despacho normal.
        decisions: [
          {
            pipelineId: 'a',
            sourceId: '',
            verdict: 'mismatch',
            reason: 'duplicado: "github:d-1" ya se despachó',
          },
        ],
      })
    })

    it('dispatches events without a key, or with another one, as always', async () => {
      const journal = deduping()
      const { engine, ran } = counting(journal)

      await engine.dispatch(createEvent('build', {}))
      await engine.dispatch(createEvent('build', {}))
      await engine.dispatch(createEvent('build', {}, { dedupeKey: 'github:d-1' }))
      await engine.dispatch(createEvent('build', {}, { dedupeKey: 'github:d-2' }))
      expect(ran).toEqual(['a', 'a', 'a', 'a'])
    })

    it('a retry that arrives while the first is still running is a duplicate too', async () => {
      let release = () => {}
      const wait = new Promise<void>((resolve) => {
        release = resolve
      })
      // Sin `dispatched`: sólo cuenta lo que está en curso.
      const { engine, ran } = counting(recording(), wait)

      const first = engine.dispatch(createEvent('build', {}, { dedupeKey: 'k' }))
      expect(await engine.dispatch(createEvent('build', {}, { dedupeKey: 'k' }))).toBe('duplicate')
      release()
      expect(await first).toBe('dispatched')
      expect(ran).toEqual(['a'])
    })

    it('a retry of one that failed runs again', async () => {
      const journal = deduping()
      let fail = true
      const engine = new Engine({
        bus: new EventBus(),
        pipelines: new StaticPipelineSource([
          new Pipeline({
            id: 'flaky',
            on: ['build'],
            do: [
              new FunctionAction({
                fn: () => {
                  if (fail) throw new Error('kaput')
                },
              }),
            ],
          }),
        ]),
        dispatchJournal: journal,
      })

      await expect(engine.dispatch(createEvent('build', {}, { dedupeKey: 'k' }))).rejects.toThrow()
      fail = false
      expect(await engine.dispatch(createEvent('build', {}, { dedupeKey: 'k' }))).toBe('dispatched')
    })

    it('a journal that throws while checking does not stop the dispatch', async () => {
      const journal: DispatchJournal = {
        record: () => {},
        dispatched: () => {
          throw new Error('base caída')
        },
      }
      const { engine, ran } = counting(journal)
      expect(await engine.dispatch(createEvent('build', {}, { dedupeKey: 'k' }))).toBe('dispatched')
      expect(ran).toEqual(['a'])
    })
  })

  it('a run that exhausted its maxRuns is recorded as exhausted, with the cap as the reason', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource(
        [
          new Pipeline({
            id: 'once',
            on: ['build'],
            key: '{{lead}}',
            do: [noop()],
            maxRuns: {
              max: 1,
              onExhausted: [new NoteStep({ kind: 'log', text: 'lead {{lead}}' })],
            },
          }),
        ],
        { id: 'p' },
      ),
      executions: new InMemoryExecutionStore(),
      dispatchJournal: journal,
    })

    await engine.dispatch(createEvent('build', { lead: 7 }))
    expect(journal.entries.at(-1)?.decisions).toEqual([
      { pipelineId: 'once', sourceId: 'p', verdict: 'ran' },
    ])
    await engine.dispatch(createEvent('build', { lead: 7 }))
    expect(journal.entries.at(-1)?.decisions).toEqual([
      {
        pipelineId: 'once',
        sourceId: 'p',
        verdict: 'exhausted',
        reason: 'agotó su tope de 1 corrida',
        notes: [{ kind: 'log', text: 'lead 7' }],
      },
    ])
  })

  it('pins the notes a run left (log, ignore) to the decision of its pipeline', async () => {
    const journal = recording()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'noted',
          on: ['build'],
          do: [
            new NoteStep({ kind: 'log', text: 'hola {{who}}' }),
            new NoteStep({ kind: 'ignored', text: 'aprobado' }),
          ],
        }),
        pipeline('quiet'),
      ]),
      dispatchJournal: journal,
    })

    await engine.dispatch(createEvent('build', { who: 'ana' }))
    expect(journal.entries.at(-1)?.decisions).toEqual([
      {
        pipelineId: 'noted',
        sourceId: '',
        verdict: 'ran',
        notes: [
          { kind: 'log', text: 'hola ana' },
          { kind: 'ignored', text: 'ignorado por aprobado' },
        ],
      },
      { pipelineId: 'quiet', sourceId: '', verdict: 'ran' },
    ])
    // Las del despacho anterior no se cuelan en el siguiente.
    await engine.dispatch(createEvent('build', { who: 'luis' }))
    expect(journal.entries.at(-1)?.decisions[0]?.notes?.[0]).toEqual({
      kind: 'log',
      text: 'hola luis',
    })
  })

  describe('notes of a run that resumes after the dispatch', () => {
    /** Una pausa sin agentes: `go` la despierta y anota; si vence, anota otra cosa. */
    function paused() {
      const late: { event: string; by: NoteAuthor; note: StepNote }[] = []
      const journal: DispatchJournal & { entries: DispatchRecord[] } = {
        ...recording(),
        note: (event, by, note) => late.push({ event: event.type, by, note }),
      }
      const engine = new Engine({
        bus: new EventBus(),
        pipelines: new StaticPipelineSource(
          [
            new Pipeline({
              id: 'waiter',
              on: ['build'],
              do: [
                new PauseAction({
                  id: 'wait',
                  branches: {
                    go: { on: ['go'], to: new NoteStep({ kind: 'log', text: 'siguió' }) },
                  },
                  timeout: { afterMs: 1_000, to: new NoteStep({ kind: 'log', text: 'venció' }) },
                }),
              ],
            }),
          ],
          { id: 'src' },
        ),
        executions: new InMemoryExecutionStore(),
        dispatchJournal: journal,
      })
      return { engine, journal, late }
    }
    const scope = { issue: 'o/r#1' }

    it('the event that wakes the pause carries its note, though its pipeline does not listen to it', async () => {
      const { engine, journal, late } = paused()
      await engine.dispatch(createEvent('build', {}, { scope }))
      expect(await engine.dispatch(createEvent('go', {}, { scope }))).toBe('resumed')

      expect(journal.entries.at(-1)?.decisions).toEqual([
        {
          pipelineId: 'waiter',
          sourceId: 'src',
          verdict: 'ran',
          notes: [{ kind: 'log', text: 'siguió' }],
        },
      ])
      expect(late).toEqual([])
    })

    it('a pause that expires on a tick sends its note to the journal', async () => {
      const { engine, late } = paused()
      await engine.dispatch(createEvent('build', {}, { scope }))
      engine.tick(Date.now() + 2_000)

      await vi.waitFor(() =>
        expect(late).toEqual([
          {
            event: 'execution.expired',
            by: { pipelineId: 'waiter', sourceId: 'src' },
            note: { kind: 'log', text: 'venció' },
          },
        ]),
      )
    })
  })
})
