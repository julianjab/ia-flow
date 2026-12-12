import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import {
  Action,
  createEvent,
  type DispatchRecord,
  Engine,
  EventBus,
  InMemoryExecutionStore,
  ProviderRegistry,
} from '@ia-flow/agent-engine'
import { DefinitionPipelineSource } from '@ia-flow/agent-engine-definitions'
import type { CanvasPipelineInput } from '@ia-flow/shared'
import { z } from 'zod'
import { SqliteCanvasStore } from '../../storage/SqliteCanvasStore.js'
import { CANVAS_ID_PREFIX } from './canvasDocs.js'
import { canvasSource } from './canvasSource.js'
import { SEEDED_CONDITIONS } from './savedConditions.js'

class FakeComment extends Action<z.ZodObject<{ body: z.ZodString }>> {
  readonly description = 'comenta'
  readonly input = z.strictObject({ body: z.string() })
  readonly posted: string[] = []
  constructor() {
    super({ id: 'comment' })
  }
  async execute(input: { body: string }): Promise<string> {
    this.posted.push(input.body)
    return 'ok'
  }
}

const PING: CanvasPipelineInput = {
  name: 'ping',
  on: 'github.issue_comment',
  uses: ['not-echo'],
  when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'pong' } }],
  enabled: true,
}

const comment = (body: string, actor: string, age?: number) =>
  createEvent('github.issue_comment', {
    comment: { body },
    actor,
    ...(age === undefined ? {} : { edad_escritura_runner: age }),
  })

function setup(bot: string | null = 'ia-flow[bot]') {
  const store = new SqliteCanvasStore(new Database(':memory:'))
  const warnings: string[] = []
  const action = new FakeComment()
  const source = new DefinitionPipelineSource(
    canvasSource({
      store,
      conditions: () => SEEDED_CONDITIONS,
      context: () => ({ runner: bot ? { bot } : {} }),
      provider: () => undefined,
      warn: (line) => warnings.push(line),
    }),
    { actions: { comment: action } },
  )
  const engine = new Engine({ bus: new EventBus(), pipelines: source })
  const selected = async (body: string, actor: string, age?: number) =>
    (await engine.select(comment(body, actor, age))).map(
      (pipeline) => store.get(pipeline.id.slice(CANVAS_ID_PREFIX.length))?.name,
    )
  return { store, source, engine, action, warnings, selected }
}

describe('canvasSource', () => {
  it('una pipeline activa la dispara su evento, en caliente; desactivada, ya no', async () => {
    const { store, selected } = setup()
    expect(await selected('/ping', 'julianjab')).toEqual([])

    const saved = store.create(PING)
    expect(await selected('/ping', 'julianjab')).toEqual(['ping'])

    store.update(saved.id, { ...PING, enabled: false })
    expect(await selected('/ping', 'julianjab')).toEqual([])
  })

  it('«No es eco»: el comentario del propio runner no la dispara', async () => {
    const { store, selected } = setup()
    store.create(PING)

    expect(await selected('/ping', 'ia-flow[bot]')).toEqual([])
    expect(await selected('hola', 'julianjab')).toEqual([])
  })

  it('«No es eco» por edad: el bot sobre un objeto donde el runner escribió hace más de 30 s, sí', async () => {
    const { store, selected } = setup()
    store.create(PING)

    // Recién escrito por el runner: eco.
    expect(await selected('/ping', 'ia-flow[bot]', 2)).toEqual([])
    expect(await selected('/ping', 'ia-flow[bot]', 30)).toEqual([])
    // Hace más de 30 s: no es eco.
    expect(await selected('/ping', 'ia-flow[bot]', 31)).toEqual(['ping'])
    // Otro actor corre aunque el runner acabe de escribir ahí.
    expect(await selected('/ping', 'julianjab', 1)).toEqual(['ping'])
  })

  it('corre sus pasos: la acción del catálogo con su input', async () => {
    const { store, engine, action } = setup()
    store.create(PING)

    await engine.dispatch(comment('/ping', 'julianjab'))

    expect(action.posted).toEqual(['pong'])
  })

  it('una que no se puede armar queda afuera con un aviso, sin apagar a las demás', async () => {
    const { store, selected, warnings } = setup(null)
    store.create(PING)
    store.create({ ...PING, name: 'sin eco', uses: [] })

    expect(await selected('/ping', 'julianjab')).toEqual(['sin eco'])
    expect(warnings).toEqual([
      'lienzo «ping»: «No es eco» necesita el login del runner ({{runner.bot}})',
    ])
  })

  it('borrarla también recarga', async () => {
    const { store, selected } = setup()
    const saved = store.create(PING)
    expect(await selected('/ping', 'julianjab')).toEqual(['ping'])

    store.remove(saved.id)
    expect(await selected('/ping', 'julianjab')).toEqual([])
  })

  it('deja afuera una activa que cierra un ciclo de tipos y avisa, sin apagar a las demás', async () => {
    const { store, selected, warnings } = setup()
    store.create(PING)
    store.create({
      ...PING,
      name: 'eco',
      on: 'loop.x',
      uses: [],
      when: [],
      steps: [{ kind: 'emit', type: 'loop.x' }],
    })

    expect(await selected('/ping', 'julianjab')).toEqual(['ping'])
    expect(warnings).toEqual(['lienzo «eco»: tipo repetido en la cadena: loop.x → loop.x'])
  })

  it('un ciclo con una apagada no cuenta: sólo se miran las activas', async () => {
    const { store, selected, warnings } = setup()
    store.create(PING)
    store.create({
      ...PING,
      name: 'a',
      on: 'x',
      uses: [],
      when: [],
      steps: [{ kind: 'emit', type: 'y' }],
    })
    store.create({
      ...PING,
      name: 'b',
      enabled: false,
      on: 'y',
      uses: [],
      when: [],
      steps: [{ kind: 'emit', type: 'x' }],
    })

    expect(await selected('/ping', 'julianjab')).toEqual(['ping'])
    expect(warnings).toEqual([])
  })
})

class Broken extends Action<z.ZodObject<{ body: z.ZodString }>> {
  readonly description = 'falla'
  readonly input = z.strictObject({ body: z.string() })
  constructor() {
    super({ id: 'broken' })
  }
  async execute(): Promise<string> {
    throw new Error('GitHub dijo 422')
  }
}

describe('canvasSource: las salidas ignorar y log', () => {
  /** Lo que el engine anotó de cada evento, con la nota de su pipeline del lienzo. */
  function journaled() {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const records: DispatchRecord[] = []
    const source = new DefinitionPipelineSource(
      canvasSource({
        store,
        conditions: () => SEEDED_CONDITIONS,
        context: () => ({ runner: { bot: 'ia-flow[bot]' } }),
        provider: () => undefined,
        warn: () => {},
      }),
      { actions: { comment: new FakeComment(), broken: new Broken() } },
    )
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: source,
      dispatchJournal: { record: (entry) => records.push(entry) },
    })
    const notes = () => records.at(-1)?.decisions[0]?.notes
    return { store, engine, records, notes }
  }

  it('log deja su texto resuelto y ignore «ignorado por ok» en la decisión de la pipeline', async () => {
    const { store, engine, notes } = journaled()
    store.create({
      ...PING,
      steps: [{ kind: 'log', text: 'pong para {{actor}}' }, { kind: 'ignore' }],
    })

    expect(await engine.dispatch(comment('/ping', 'ana'))).toBe('dispatched')
    expect(notes()).toEqual([
      { kind: 'log', text: 'pong para ana' },
      { kind: 'ignored', text: 'ignorado por ok' },
    ])
  })

  it('la salida «error»: si un paso falla corre on_error, y su ignore dice «por error»', async () => {
    const { store, engine, records, notes } = journaled()
    store.create({
      ...PING,
      steps: [{ kind: 'action', action: 'broken', with: { body: 'x' } }],
      on_error: [{ kind: 'log', text: 'falló para {{actor}}' }, { kind: 'ignore' }],
    })

    expect(await engine.dispatch(comment('/ping', 'ana'))).toBe('dispatched')
    expect(records.at(-1)?.outcome).toBe('dispatched')
    expect(notes()).toEqual([
      { kind: 'log', text: 'falló para ana' },
      { kind: 'ignored', text: 'ignorado por error' },
    ])
  })

  it('sin on_error, el paso que falla deja el evento en error', async () => {
    const { store, engine, records } = journaled()
    store.create({ ...PING, steps: [{ kind: 'action', action: 'broken', with: { body: 'x' } }] })

    await expect(engine.dispatch(comment('/ping', 'ana'))).rejects.toThrow()
    expect(records.at(-1)?.outcome).toBe('error')
  })
})

describe('canvasSource: clave y tope de corridas («Una vez por issue»)', () => {
  function onceByIssue(key: string | undefined) {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const records: DispatchRecord[] = []
    const action = new FakeComment()
    const source = new DefinitionPipelineSource(
      canvasSource({
        store,
        conditions: () => SEEDED_CONDITIONS,
        context: () => ({ runner: { bot: 'ia-flow[bot]' } }),
        provider: () => undefined,
        warn: () => {},
      }),
      { actions: { comment: action } },
    )
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: source,
      executions: new InMemoryExecutionStore(),
      dispatchJournal: { record: (entry) => records.push(entry) },
    })
    store.create({
      ...PING,
      name: 'Una vez por issue',
      when: [{ field: 'comment.body', op: 'eq', value: '/lead' }],
      steps: [{ kind: 'action', action: 'comment', with: { body: 'lead {{issue.number}}' } }],
      ...(key ? { key, max_runs: { max: 1, on_exhausted: [] } } : {}),
    })
    const lead = (issue: number) =>
      engine.dispatch(
        createEvent('github.issue_comment', {
          comment: { body: '/lead' },
          actor: 'julianjab',
          issue: { number: issue },
        }),
      )
    const decision = () => records.at(-1)?.decisions[0]
    return { action, lead, decision }
  }

  it('dos /lead en #2 dan una corrida y un tope (veredicto exhausted); uno en #3 corre', async () => {
    const { action, lead, decision } = onceByIssue('{{issue.number}}')

    await lead(2)
    await lead(2)
    expect(decision()).toMatchObject({
      verdict: 'exhausted',
      reason: 'agotó su tope de 1 corrida',
      notes: [{ kind: 'log', text: 'para la clave 2' }],
    })
    await lead(3)
    expect(action.posted).toEqual(['lead 2', 'lead 3'])
  })

  it('sin clave (ni tope), cada evento corre por su cuenta', async () => {
    const { action, lead } = onceByIssue(undefined)

    await lead(2)
    await lead(2)
    expect(action.posted).toEqual(['lead 2', 'lead 2'])
  })
})

describe('canvasSource: el agente escrito en la pipeline', () => {
  /** El provider falso elige `exit` (lo que haría el modelo) y guarda el prompt que leyó. */
  function withAgent(exit: string) {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const prompts: string[] = []
    const providers = new ProviderRegistry().register({
      id: 'mac',
      run: async (ctx) => {
        prompts.push(ctx.prompt)
        await ctx.tools.find((tool) => tool.name === `submit_${exit}`)?.handler({})
        return { outcome: 'success' }
      },
    })
    const bus = new EventBus()
    const emitted: string[] = []
    bus.subscribe('*', async (event) => {
      emitted.push(event.type)
    })
    const source = new DefinitionPipelineSource(
      canvasSource({
        store,
        conditions: () => SEEDED_CONDITIONS,
        context: () => ({ runner: {} }),
        provider: () => 'mac',
        warn: () => {},
      }),
      { actions: { comment: new FakeComment() }, providers },
    )
    const engine = new Engine({ bus, pipelines: source })
    store.create({
      name: 'clasificar-lead',
      on: 'acme.lead_created',
      steps: [
        {
          kind: 'agent',
          prompt: 'Clasificá el lead {{lead_id}} de {{pais}}',
          exits: [
            {
              name: 'calificado',
              when: 'tiene presupuesto',
              steps: [
                { kind: 'emit', type: 'acme.lead.qualified', payload: { id: '{{lead_id}}' } },
              ],
            },
            { name: 'descartado', steps: [] },
          ],
        },
      ],
      enabled: true,
    })
    return { engine, prompts, emitted }
  }

  it('corre con el provider del runner, lee el evento y su salida emite', async () => {
    const { engine, prompts, emitted } = withAgent('calificado')
    await engine.dispatch(createEvent('acme.lead_created', { lead_id: 7, pais: 'CO' }))
    expect(prompts).toEqual(['Clasificá el lead 7 de CO'])
    expect(emitted).toContain('acme.lead.qualified')
  })

  it('otra salida, otros pasos: «descartado» termina sin emitir', async () => {
    const { engine, emitted } = withAgent('descartado')
    await engine.dispatch(createEvent('acme.lead_created', { lead_id: 8, pais: 'MX' }))
    expect(emitted).not.toContain('acme.lead.qualified')
  })
})

describe('canvasSource: entrada y acción compuesta, de punta a punta', () => {
  it('«avisar y anotar» con {{input.pais}} deja la nota «lead de CO»', async () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const records: DispatchRecord[] = []
    const warnings: string[] = []
    const source = new DefinitionPipelineSource(
      canvasSource({
        store,
        conditions: () => SEEDED_CONDITIONS,
        composites: () => store.composites(),
        context: () => ({ runner: { bot: 'ia-flow[bot]' } }),
        provider: () => undefined,
        warn: (line) => warnings.push(line),
      }),
      { actions: {} },
    )
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: source,
      dispatchJournal: { record: (entry) => records.push(entry) },
    })
    store.saveComposite({
      id: 'avisar-y-anotar',
      name: 'Avisar y anotar',
      params: [{ name: 'texto', label: 'Texto', type: 'text' }],
      steps: [{ kind: 'log', text: '{{params.texto}}' }],
    })
    store.create({
      name: 'Lead nuevo',
      on: 'acme.lead_created',
      inputs: { pais: 'lead.pais' },
      steps: [
        { kind: 'composite', id: 'avisar-y-anotar', with: { texto: 'lead de {{input.pais}}' } },
      ],
      enabled: true,
    })

    const event = createEvent('acme.lead_created', { lead: { pais: 'CO' }, actor: 'acme' })
    expect(await engine.dispatch(event)).toBe('dispatched')
    expect(warnings).toEqual([])
    expect(records.at(-1)?.decisions[0]?.notes).toEqual([{ kind: 'log', text: 'lead de CO' }])
  })

  it('una que usa una compuesta que no existe queda afuera con aviso', () => {
    const { store, warnings, source } = setup()
    store.create({
      ...PING,
      steps: [{ kind: 'composite', id: 'nada', with: {} }],
    })
    expect(source.list()).toEqual([])
    expect(warnings).toEqual(['lienzo «ping»: usa "nada", que no es una acción compuesta'])
  })
})
