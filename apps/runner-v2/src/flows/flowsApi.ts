/**
 * `/api/flows`: la web lista, crea, guarda y borra flujos. Un flujo se manda entero y se valida
 * contra el catálogo y los otros flujos, y se compila y se carga como lo haría el runner, antes de
 * guardarlo: un 422 dice qué falla, en castellano, para mostrarlo tal cual.
 *
 * Con la config del runner, además: un proyecto de la config se importa como flujo
 * (`readCards`), y un flujo se exporta como los archivos de la carpeta de su proyecto.
 */
import {
  type Flow,
  type FlowCatalog,
  type FlowExport,
  FlowImportRequestSchema,
  type FlowInput,
  FlowInputSchema,
  type FlowsResponse,
} from '@ia-flow/shared'
import { type ApiRouter, HttpError } from '../http/ApiRouter.js'
import { readCards } from './cards/readCards.js'
import { exportFiles } from './exportFlow.js'
import type { FlowStore } from './FlowStore.js'
import type { FlowRunner } from './flowConfig.js'
import { flowDefinitions, flowProblems, writesOf } from './flowDefinitions.js'
import { ANY_ACTION_CATALOGS, type Definitions } from './loadDefinitions.js'
import { validateFlow } from './validateFlow.js'

export interface FlowsApiOptions {
  store: FlowStore
  /** Lo fijo más lo que el runner ve en este momento (repos, Projects y sus columnas). */
  catalog: () => Promise<FlowCatalog>
  log: (line: string) => void
  /** La config y los catálogos del runner. Sin esto, un flujo se compila solo y con cualquier
   *  acción, y no hay importar ni exportar. */
  runner?: FlowRunner
}

/** Compilado solo y con cualquier acción: lo que se puede ver sin un runner. */
export const loadsAlone = (input: FlowInput, catalog: FlowCatalog) =>
  flowProblems(input, { catalog, catalogs: ANY_ACTION_CATALOGS })

async function input(req: { json(): Promise<unknown> }) {
  const parsed = FlowInputSchema.safeParse(await req.json())
  if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
  return parsed.data
}

/** Las definiciones en disco del proyecto que lee la fuente del flujo, si hay uno. */
function baseOf(runner: FlowRunner, input: FlowInput) {
  const project = runner.config.projectOf(input.source)
  if (!project) return {}
  try {
    return { project, base: runner.config.definitions(project) }
  } catch (error) {
    throw new HttpError(
      422,
      `La config del proyecto ${project} no se lee: ${(error as Error).message}`,
    )
  }
}

export function registerFlowRoutes(router: ApiRouter, options: FlowsApiOptions): void {
  const { store, runner } = options

  const loads = (body: FlowInput, catalog: FlowCatalog) => {
    if (!runner) return loadsAlone(body, catalog)
    const { base } = baseOf(runner, body)
    return flowProblems(body, { ...(base ? { base } : {}), catalog, ...runner.catalogs(body) })
  }

  const checked = async (body: FlowInput, id?: string) => {
    const catalog = await options.catalog()
    const problems = validateFlow(body, {
      catalog,
      others: store.list().filter((flow) => flow.id !== id),
    })
    // Lo que no cuadra con el catálogo se dice primero: compilarlo antes sólo agregaría ruido.
    if (!problems.length) problems.push(...loads(body, catalog))
    if (problems.length) throw new HttpError(422, problems.join(' · '))
    return body
  }

  const withRunner = () => {
    if (!runner) throw new HttpError(404, 'Este runner no tiene una config de donde leer')
    return runner
  }

  router.get(
    '/api/flows',
    async (): Promise<FlowsResponse> => ({ flows: store.list(), catalog: await options.catalog() }),
  )

  router.post('/api/flows', async (req) => {
    const flow = store.create(await checked(await input(req)))
    options.log(`flujo «${flow.name}» creado`)
    return flow
  })

  router.post('/api/flows/import', async (req): Promise<Flow> => {
    const { config } = withRunner()
    const parsed = FlowImportRequestSchema.safeParse(await req.json())
    if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
    const { project: id, name } = parsed.data
    const project = config.project(id)
    if (!project) throw new HttpError(404, `La config no tiene el proyecto ${id}`)
    const catalog = await options.catalog()
    let definitions: Definitions
    try {
      definitions = config.definitions(id)
    } catch (error) {
      throw new HttpError(
        422,
        `La config del proyecto ${id} no se lee: ${(error as Error).message}`,
      )
    }
    const taken = new Set(store.list().flatMap((flow) => flow.repos))
    const flow = store.create(
      await checked({
        name: name ?? id,
        paused: false,
        repos: project.repos.filter((repo) => !taken.has(repo)),
        source: project.source,
        template: catalog.templates[0]?.id ?? 'basic',
        ...(catalog.providers[0] ? { provider: catalog.providers[0] } : {}),
        board: readCards(
          definitions.agents.map((located) => located.doc),
          definitions.pipelines.map((located) => located.doc),
          writesOf(catalog),
        ),
      }),
    )
    options.log(`flujo «${flow.name}» importado de ${id}`)
    return flow
  })

  router.get('/api/flows/:id/export', async (req): Promise<FlowExport> => {
    const flow = store.get(req.params.id as string)
    if (!flow) throw new HttpError(404, 'Ese flujo no existe')
    const catalog = await options.catalog()
    const { project, base } = runner ? baseOf(runner, flow) : {}
    const dir = project ? runner?.config.project(project)?.dir : undefined
    let definitions: Definitions
    try {
      definitions = flowDefinitions(flow, base, writesOf(catalog))
    } catch (error) {
      throw new HttpError(422, `No se puede escribir la config: ${(error as Error).message}`)
    }
    const raw = runner?.config.raw ?? (() => '')
    return {
      ...(project ? { project } : {}),
      files: exportFiles(definitions, flow.board.manual, dir, raw, base),
    }
  })

  router.post('/api/flows/:id', async (req) => {
    const id = req.params.id as string
    if (!store.get(id)) throw new HttpError(404, 'Ese flujo no existe')
    const flow = store.update(id, await checked(await input(req), id))
    if (!flow) throw new HttpError(404, 'Ese flujo no existe')
    options.log(`flujo «${flow.name}» guardado`)
    return flow
  })

  router.delete('/api/flows/:id', async (req) => {
    if (!store.remove(req.params.id as string)) throw new HttpError(404, 'Ese flujo no existe')
    return { ok: true }
  })
}
