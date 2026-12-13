import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SqliteEventSamples } from '@ia-flow/agent-engine-datasource-sqlite'
import type { AppInstallation, CanvasPipelineInput, EventLogEntry } from '@ia-flow/shared'
import { inferSchema } from '../../events/inferSchema.js'
import { observeSchema } from '../../events/schemaVersions.js'
import { ApiRouter } from '../../http/ApiRouter.js'
import { SqliteCanvasStore } from '../../storage/SqliteCanvasStore.js'
import { SqliteHookSources } from '../../storage/SqliteHookSources.js'
import { SqliteSchemaVersions } from '../../storage/SqliteSchemaVersions.js'
import { aesGcmBox } from '../../storage/secretBox.js'
import { GithubAppError } from '../GithubAppAccess.js'
import { registerCanvasRoutes } from './canvasApi.js'
import { resolvedPipeline } from './canvasDocs.js'
import { expandUses, orgConditions, SEEDED_CONDITIONS } from './savedConditions.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

/** Lo que devuelve el `event_log` del fixture; cada test pone lo suyo. */
let logged: EventLogEntry[] = []

const installs: AppInstallation[] = [
  { id: 1, account: 'acme', account_type: 'Organization', can_admin: true },
  { id: 2, account: 'other', account_type: 'Organization', can_admin: false },
]

const PING: CanvasPipelineInput = {
  name: 'ping',
  on: 'github.issue_comment',
  uses: ['not-echo'],
  when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'pong' } }],
}

async function start(installation = 1, inMemory = false, lines: string[] = []) {
  const router = new ApiRouter({ token: 'runner-token', log: () => {} })
  const database = new Database(':memory:')
  const samples = new SqliteEventSamples({ database })
  const hookSources = new SqliteHookSources(database, aesGcmBox(randomBytes(32)))
  const schemas = new SqliteSchemaVersions(database)
  const store = new SqliteCanvasStore(database)
  samples.record({
    type: 'github.issue_comment',
    eventId: 'e1',
    payload: { comment: { body: '/ping' }, issue: { number: 3 }, sender: { login: 'ana' } },
    recordedAt: '2026-12-11T00:00:00Z',
  })
  observeSchema(
    schemas,
    'github.issue_comment',
    inferSchema(samples.list('github.issue_comment').map((sample) => sample.payload)),
    '2026-12-11T00:00:00Z',
  )
  registerCanvasRoutes(router, {
    access: {
      installation: async (token, id) => {
        if (token !== 'user-token') throw new GithubAppError(401, 'El login de GitHub venció')
        const found = installs.find((i) => i.id === id)
        if (!found) throw new GithubAppError(404, 'Esa instalación no existe')
        return found
      },
      repos: async () => ['acme/api', 'acme/web'],
    },
    installation,
    store,
    samples,
    schemas,
    hooks: () => hookSources,
    providers: () => ['mac'],
    actions: () => [
      {
        id: 'comment',
        description: 'comenta',
        input: { type: 'object' },
        writes: true,
        use: 'raw',
        needs: [],
      },
    ],
    conditions: () => orgConditions(store),
    seeded: SEEDED_CONDITIONS,
    bot: () => 'ia-flow[bot]',
    inMemory,
    events: (type, limit) => logged.filter((entry) => entry.type === type).slice(0, limit),
    chain: (originId) => ({
      origin_id: originId,
      events: logged.filter((entry) => entry.origin_id === originId),
      cost_usd: 1.25,
    }),
    problems: (pipeline, conditions, composites) => {
      if (pipeline.steps.some((step) => step.kind === 'action' && step.action !== 'comment')) {
        return ['la action "nope" no está']
      }
      try {
        resolvedPipeline(pipeline, composites ?? store.composites())
        expandUses(pipeline.uses, conditions ?? orgConditions(store), {
          runner: { bot: 'ia-flow[bot]' },
        })
        return []
      } catch (err) {
        return [(err as Error).message]
      }
    },
    log: (line) => lines.push(line),
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}/api/app/installations${path}`, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        'x-github-token': init.token ?? 'user-token',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
}

describe('canvasApi', () => {
  it('los tipos: los que llegaron, los declarados y los crudos conocidos', async () => {
    const call = await start()
    const { types } = (await (await call('/1/events/types')).json()) as {
      types: { type: string; origins: string[]; samples: number }[]
    }
    const comment = types.find((t) => t.type === 'github.issue_comment')
    expect(comment).toEqual({
      type: 'github.issue_comment',
      origins: ['seen', 'known'],
      samples: 1,
    })
    expect(types.some((t) => t.origins.includes('declared'))).toBe(true)
  })

  it('los providers del agente van con el catálogo de acciones; el primero, el default', async () => {
    const call = await start()
    const body = (await (await call('/1/catalog/actions')).json()) as {
      providers: string[]
      repos: string[]
    }
    expect(body.providers).toEqual(['mac'])
    // T45: los repos de la instalación, a los que se puede acotar una pipeline.
    expect(body.repos).toEqual(['acme/api', 'acme/web'])
  })

  it('un tipo que declara una pipeline en emits entra al catálogo con su esquema', async () => {
    const call = await start()
    const saved = await call('/1/canvas', {
      method: 'POST',
      body: {
        ...PING,
        steps: [{ kind: 'emit', type: 'acme.lead.qualified' }],
        emits: [{ type: 'acme.lead.qualified', fields: [{ path: 'id', type: 'number' }] }],
      },
    })
    expect(saved.status).toBe(200)
    const { types } = (await (await call('/1/events/types')).json()) as {
      types: { type: string; origins: string[]; label?: string }[]
    }
    expect(types.find((t) => t.type === 'acme.lead.qualified')).toMatchObject({
      origins: ['declared'],
      label: 'lo emite «ping»',
    })
    const schema = (await (await call('/1/events/types/acme.lead.qualified/schema')).json()) as {
      source: string
      fields: { path: string }[]
    }
    expect(schema.source).toBe('declared')
    expect(schema.fields.map((field) => field.path)).toEqual(['id'])
  })

  it('el esquema de un crudo conocido es el declarado, más lo que traen sus muestras', async () => {
    const call = await start()
    const schema = (await (
      await call(`/1/events/types/${encodeURIComponent('github.issue_comment')}/schema`)
    ).json()) as { source: string; fields: { path: string; type: string }[] }
    expect(schema.source).toBe('declared')
    const types = Object.fromEntries(schema.fields.map((f) => [f.path, f.type]))
    expect(types['comment.body']).toBe('string')
    expect(types['sender.login']).toBe('string')
    expect(types['issue.number']).toBe('number')
    expect(types['repository.full_name']).toBe('string')
    // Sólo en la muestra: lo inferido se suma.
    expect(types.sender).toBe('object')
  })

  it('el esquema trae la versión de lo inferido; un tipo sin muestras, ninguna', async () => {
    const call = await start()
    const schema = (await (
      await call(`/1/events/types/${encodeURIComponent('github.issue_comment')}/schema`)
    ).json()) as { version?: { version: number; since: string } }
    expect(schema.version).toMatchObject({ version: 1, since: '2026-12-11T00:00:00Z' })
    const none = (await (await call('/1/events/types/acme.nada/schema')).json()) as {
      version?: unknown
    }
    expect(none.version).toBeUndefined()
  })

  it('guarda, lista, edita y borra una pipeline', async () => {
    const call = await start()
    const fresh = (await (await call('/1/canvas')).json()) as { in_memory: boolean }
    expect(fresh.in_memory).toBe(false)
    const created = (await (await call('/1/canvas', { method: 'POST', body: PING })).json()) as {
      id: string
      enabled: boolean
    }
    expect(created.enabled).toBe(false)

    const updated = await call(`/1/canvas/${created.id}`, {
      method: 'POST',
      body: { ...PING, enabled: true },
    })
    expect(((await updated.json()) as { enabled: boolean }).enabled).toBe(true)

    const { pipelines } = (await (await call('/1/canvas')).json()) as { pipelines: unknown[] }
    expect(pipelines).toHaveLength(1)

    expect((await call(`/1/canvas/${created.id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await call(`/1/canvas/${created.id}`, { method: 'DELETE' })).status).toBe(404)
  })

  it('un body inválido es un 400 dicho en palabras, no el JSON de zod', async () => {
    const call = await start()
    const res = await call('/1/canvas', {
      method: 'POST',
      body: { ...PING, on_error: [{ kind: 'log', text: '' }] },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe(
      'Falta el texto del paso 1 si falla',
    )
  })

  it('una que no carga no se guarda: 422 con el motivo', async () => {
    const call = await start()
    const res = await call('/1/canvas', {
      method: 'POST',
      body: { ...PING, steps: [{ kind: 'action', action: 'nope', with: {} }] },
    })
    expect(res.status).toBe(422)
    expect(((await res.json()) as { error: string }).error).toContain('nope')
  })

  it('acotada a repos de la instalación: se guarda; a uno que la App no ve, 422', async () => {
    const call = await start()
    const saved = await call('/1/canvas', {
      method: 'POST',
      body: { ...PING, repos: ['acme/api'] },
    })
    expect(((await saved.json()) as { repos: string[] }).repos).toEqual(['acme/api'])
    const res = await call('/1/canvas', {
      method: 'POST',
      body: { ...PING, repos: ['acme/api', 'otra/cosa'] },
    })
    expect(res.status).toBe(422)
    expect(((await res.json()) as { error: string }).error).toContain('otra/cosa')
  })

  it('la clave (sin espacios en los bordes) y el tope de corridas se guardan', async () => {
    const call = await start()
    const max_runs = { max: 1, on_exhausted: [] }
    const body = { ...PING, key: ' {{issue.number}} ', max_runs }
    const created = await (await call('/1/canvas', { method: 'POST', body })).json()
    expect(created).toMatchObject({ key: '{{issue.number}}', max_runs })
  })

  it('sólo el admin de la instalación del runner, con su login', async () => {
    expect((await (await start())('/1/canvas', { token: 'otro' })).status).toBe(401)
    expect((await (await start(2))('/2/canvas')).status).toBe(403)
    expect((await (await start())('/2/canvas')).status).toBe(404)
  })

  it('el explorador: los eventos en que el engine decidió sobre ella, con «No es eco» por su nombre', async () => {
    const call = await start()
    const created = (await (await call('/1/canvas', { method: 'POST', body: PING })).json()) as {
      id: string
    }
    const entry = (id: string, decisions: EventLogEntry['decisions']): EventLogEntry => ({
      id,
      type: 'github.issue_comment',
      occurred_at: '2026-12-11T00:00:00Z',
      depth: 0,
      summary: { actor: 'x' },
      outcome: 'ignored',
      decisions,
    })
    const mine = `canvas-${created.id}`
    logged = [
      entry('pong', [
        {
          pipeline_id: mine,
          source_id: 'canvas',
          verdict: 'mismatch',
          reason: 'no cumple: actor neq "ia-flow[bot]" (vino "ia-flow[bot]")',
        },
      ]),
      entry('otra', [{ pipeline_id: 'canvas-otra', source_id: 'canvas', verdict: 'ran' }]),
      entry('ping', [{ pipeline_id: mine, source_id: 'canvas', verdict: 'ran' }]),
    ]
    const { events } = (await (await call(`/1/canvas/${created.id}/events`)).json()) as {
      events: { id: string; verdict: string; reason?: string }[]
    }
    logged = []
    expect(events.map((e) => [e.id, e.verdict])).toEqual([
      ['pong', 'mismatch'],
      ['ping', 'ran'],
    ])
    expect(events[0]?.reason).toBe('no cumple: No es eco (actor vino "ia-flow[bot]")')
    expect((await call('/1/canvas/nada/events')).status).toBe(404)
  })

  it('en memoria: lo dice al arrancar y en la lista', async () => {
    const lines: string[] = []
    const call = await start(1, true, lines)
    expect(lines.some((line) => line.includes('el lienzo vive en memoria'))).toBe(true)
    const listed = (await (await call('/1/canvas')).json()) as { in_memory: boolean }
    expect(listed.in_memory).toBe(true)
  })

  it('los ajustes de la org: vacíos al principio, se guardan y se leen', async () => {
    const lines: string[] = []
    const call = await start(1, false, lines)
    expect(await (await call('/1/canvas/settings')).json()).toEqual({ limits: {} })

    const saved = await call('/1/canvas/settings', {
      method: 'POST',
      body: { limits: { max_depth: 3, max_cost_per_origin: 2 } },
    })
    expect(saved.status).toBe(200)
    expect(lines.some((line) => line.includes('topes de la org'))).toBe(true)
    expect(await (await call('/1/canvas/settings')).json()).toEqual({
      limits: { max_depth: 3, max_cost_per_origin: 2 },
    })
  })

  it('unos ajustes inválidos son un 400 y no se guardan', async () => {
    const call = await start()
    const res = await call('/1/canvas/settings', {
      method: 'POST',
      body: { limits: { max_depth: -1 } },
    })
    expect(res.status).toBe(400)
    expect(await (await call('/1/canvas/settings')).json()).toEqual({ limits: {} })
  })

  it('los ajustes piden el login del admin como el resto', async () => {
    const call = await start()
    expect((await call('/1/canvas/settings', { token: 'otro' })).status).toBe(401)
  })

  it('la cadena de un origin: sus eventos y lo que gastó', async () => {
    const call = await start()
    logged = [
      {
        id: 'a',
        type: 't',
        occurred_at: '2026-12-11T00:00:00Z',
        depth: 0,
        summary: {},
        outcome: 'dispatched',
        decisions: [],
        origin_id: 'root',
      },
    ]
    const chain = (await (await call('/1/canvas/chains/root')).json()) as {
      origin_id: string
      events: { id: string }[]
      cost_usd: number
    }
    logged = []
    expect(chain.origin_id).toBe('root')
    expect(chain.events.map((e) => e.id)).toEqual(['a'])
    expect(chain.cost_usd).toBe(1.25)
    expect((await call('/1/canvas/chains/root', { token: 'otro' })).status).toBe(401)
  })

  it('las fuentes de webhook: el secreto sale al crear y al regenerar, nunca en la lista', async () => {
    const lines: string[] = []
    const call = await start(1, false, lines)
    const created = await call('/1/hooks', {
      method: 'POST',
      body: { name: 'acme', id_field: 'lead_id' },
    })
    const { source, secret } = (await created.json()) as {
      source: { path: string }
      secret: string
    }
    expect(secret).toMatch(/^whsec_/)
    expect(source).toMatchObject({ name: 'acme', id_field: 'lead_id', path: '/hooks/1/acme' })

    const listed = await (await call('/1/hooks')).text()
    expect(listed).toContain('"acme"')
    expect(listed).not.toContain(secret)

    const again = await call('/1/hooks', { method: 'POST', body: { name: 'acme' } })
    expect(again.status).toBe(409)
    const rotated = (await (await call('/1/hooks/acme/secret', { method: 'POST' })).json()) as {
      secret: string
    }
    expect(rotated.secret).not.toBe(secret)
    expect((await call('/1/hooks/acme', { method: 'DELETE' })).status).toBe(200)
    expect((await call('/1/hooks/acme', { method: 'DELETE' })).status).toBe(404)
    expect(lines.join()).not.toContain(secret)
    expect(lines.join()).not.toContain(rotated.secret)
  })

  it('una fuente con un nombre inválido es un 400 en palabras; otra instalación, un 404', async () => {
    const call = await start()
    const bad = await call('/1/hooks', { method: 'POST', body: { name: 'Acme!' } })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toBe(
      'El nombre: minúsculas, dígitos y guiones sueltos; empieza con una letra',
    )
    expect((await call('/2/hooks')).status).toBe(404)
  })

  describe('condiciones guardadas', () => {
    const PAIS_EN = {
      id: 'pais-en',
      name: 'País en',
      description: 'el lead es de uno de estos países',
      when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
      params: [{ name: 'paises', label: 'Países', type: 'list', default: ['CO'] }],
    }
    const conditionsOf = async (call: Awaited<ReturnType<typeof start>>) =>
      (
        (await (await call('/1/canvas/conditions')).json()) as {
          conditions: { id: string; seeded: boolean; used_by: { name: string }[] }[]
        }
      ).conditions

    it('crea una con parámetros, y dice en qué pipelines se usa', async () => {
      const call = await start()
      expect((await call('/1/canvas/conditions', { method: 'POST', body: PAIS_EN })).status).toBe(
        200,
      )
      expect((await call('/1/canvas/conditions', { method: 'POST', body: PAIS_EN })).status).toBe(
        409,
      )
      const uses = [{ id: 'pais-en', with: { paises: ['CO', 'MX'] } }]
      const saved = await call('/1/canvas', {
        method: 'POST',
        body: { ...PING, name: 'Clasificar', uses: ['not-echo', ...uses] },
      })
      expect(saved.status).toBe(200)
      const conditions = await conditionsOf(call)
      expect(conditions.map((c) => [c.id, c.seeded, c.used_by.map((p) => p.name)])).toEqual([
        ['not-echo', true, ['Clasificar']],
        ['pais-en', false, ['Clasificar']],
      ])
    })

    it('422 si usa un parámetro que no declara, o si el cambio rompe una pipeline que la usa', async () => {
      const call = await start()
      const undeclared = await call('/1/canvas/conditions', {
        method: 'POST',
        body: { ...PAIS_EN, params: [] },
      })
      expect(undeclared.status).toBe(422)
      await call('/1/canvas/conditions', { method: 'POST', body: PAIS_EN })
      await call('/1/canvas', {
        method: 'POST',
        body: { ...PING, name: 'Clasificar', uses: ['pais-en'] },
      })
      const required = await call('/1/canvas/conditions/pais-en', {
        method: 'POST',
        body: { ...PAIS_EN, params: [{ name: 'paises', label: 'Países', type: 'list' }] },
      })
      expect(required.status).toBe(422)
      expect(((await required.json()) as { error: string }).error).toContain(
        '«Clasificar»: «País en» necesita un valor para «Países»',
      )
    })

    it('no se borra una que se usa; una sembrada vuelve a como venía', async () => {
      const call = await start()
      await call('/1/canvas/conditions', { method: 'POST', body: PAIS_EN })
      await call('/1/canvas', { method: 'POST', body: { ...PING, uses: ['pais-en'] } })
      expect((await call('/1/canvas/conditions/pais-en', { method: 'DELETE' })).status).toBe(409)
      expect((await call('/1/canvas/conditions/not-echo', { method: 'DELETE' })).status).toBe(400)
      const echo = (await conditionsOf(call)).find((c) => c.id === 'not-echo') as unknown as Record<
        string,
        unknown
      >
      const edited = await call('/1/canvas/conditions/not-echo', {
        method: 'POST',
        body: { id: 'not-echo', name: 'No es eco', description: 'editada', when: echo.when },
      })
      expect(edited.status).toBe(200)
      expect((await call('/1/canvas/conditions/not-echo', { method: 'DELETE' })).status).toBe(200)
      expect((await call('/1/canvas/conditions/nada', { method: 'DELETE' })).status).toBe(404)
    })
  })

  it('una pipeline que usa una acción compuesta que no existe no se guarda', async () => {
    const call = await start()
    const saved = await call('/1/canvas', {
      method: 'POST',
      body: { ...PING, steps: [{ kind: 'composite', id: 'avisar-y-anotar', with: {} }] },
    })
    expect(saved.status).toBe(422)
    expect(((await saved.json()) as { error: string }).error).toContain(
      'que no es una acción compuesta',
    )
  })
})
