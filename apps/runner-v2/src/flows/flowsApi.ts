/**
 * `/api/flows`: la web lista, crea, guarda y borra flujos. Un flujo se manda entero y se valida
 * contra el catálogo y los otros flujos, y se compila y se carga como lo haría el runner, antes de
 * guardarlo: un 422 dice qué falla, en castellano, para mostrarlo tal cual.
 */
import {
  type FlowCatalog,
  type FlowInput,
  FlowInputSchema,
  type FlowsResponse,
} from '@ia-flow/shared'
import { type ApiRouter, HttpError } from '../http/ApiRouter.js'
import type { FlowStore } from './FlowStore.js'
import { flowProblems } from './flowDefinitions.js'
import { ANY_ACTION_CATALOGS } from './loadDefinitions.js'
import { validateFlow } from './validateFlow.js'

export interface FlowsApiOptions {
  store: FlowStore
  /** Lo fijo más lo que el runner ve en este momento (repos, Projects y sus columnas). */
  catalog: () => Promise<FlowCatalog>
  log: (line: string) => void
  /** Lo que impide que el runner cargue el flujo. Default: compilarlo solo, con cualquier
   *  acción (sin la config de un proyecto ni las acciones de un runner). */
  loads?: (input: FlowInput, catalog: FlowCatalog) => string[]
}

/** Compilado solo y con cualquier acción: lo que se puede ver sin un runner. */
export const loadsAlone = (input: FlowInput, catalog: FlowCatalog) =>
  flowProblems(input, { catalog, catalogs: ANY_ACTION_CATALOGS })

async function input(req: { json(): Promise<unknown> }) {
  const parsed = FlowInputSchema.safeParse(await req.json())
  if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
  return parsed.data
}

export function registerFlowRoutes(router: ApiRouter, options: FlowsApiOptions): void {
  const { store } = options

  const loads = options.loads ?? loadsAlone
  const checked = async (body: Awaited<ReturnType<typeof input>>, id?: string) => {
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

  router.get(
    '/api/flows',
    async (): Promise<FlowsResponse> => ({ flows: store.list(), catalog: await options.catalog() }),
  )

  router.post('/api/flows', async (req) => {
    const flow = store.create(await checked(await input(req)))
    options.log(`flujo «${flow.name}» creado`)
    return flow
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
