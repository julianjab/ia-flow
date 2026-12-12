/**
 * `/api/app/installations/:installation/canvas/actions`: las acciones compuestas de la org, para
 * el admin de la instalación (el mismo control que el lienzo). Espejo de `conditionsApi.ts`: cada
 * una sale con las pipelines que la usan («se usa en N»); un cambio llega a todas, así que antes
 * de guardarlo se prueba que cada una siga cargando, y no se borra una que se usa.
 */
import {
  type CanvasPipeline,
  type CompositeAction,
  type CompositeActionInput,
  CompositeActionInputSchema,
  type CompositeActionsResponse,
  type CompositeActionUsage,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { canvasIssues } from './canvasIssues.js'
import { compositeProblems, compositeUsedBy } from './compositeActions.js'

const PUBLIC = { public: true }

export interface CompositeRoutes {
  base: string
  /** Admin de la instalación de este runner, o tira. */
  admitted: (req: ApiRequest) => Promise<void>
  store: {
    list(): CanvasPipeline[]
    composites(): CompositeAction[]
    saveComposite(input: CompositeActionInput): CompositeAction
    removeComposite(id: string): boolean
  }
  /** Lo que impide que una pipeline cargue con estas compuestas (vacío si carga). */
  problems: (pipeline: CanvasPipeline, composites: readonly CompositeAction[]) => string[]
}

export function registerCompositeRoutes(router: ApiRouter, options: CompositeRoutes): void {
  const { base, store } = options
  const find = (id: string) => store.composites().find((action) => action.id === id)
  const withUsage = (action: CompositeAction): CompositeActionUsage => ({
    ...action,
    used_by: compositeUsedBy(action.id, store.list()),
  })

  /** El body validado, o 400/422: sus propios problemas y los de cada pipeline que la usa. */
  const checked = async (req: ApiRequest): Promise<CompositeAction> => {
    const parsed = CompositeActionInputSchema.safeParse(await req.json())
    if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
    const own = compositeProblems(parsed.data)
    if (own.length) throw new HttpError(422, own.join(' · '))
    const next = [...store.composites().filter((a) => a.id !== parsed.data.id), parsed.data]
    const broken = store
      .list()
      .filter((pipeline) => compositeUsedBy(parsed.data.id, [pipeline]).length > 0)
      .flatMap((pipeline) =>
        options.problems(pipeline, next).map((problem) => `«${pipeline.name}»: ${problem}`),
      )
    if (broken.length) throw new HttpError(422, broken.join(' · '))
    return parsed.data
  }

  router.get(
    `${base}/canvas/actions`,
    async (req): Promise<CompositeActionsResponse> => {
      await options.admitted(req)
      return { actions: store.composites().map(withUsage) }
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas/actions`,
    async (req): Promise<CompositeActionUsage> => {
      await options.admitted(req)
      const input = await checked(req)
      if (find(input.id)) throw new HttpError(409, `Ya hay una acción «${input.id}»`)
      return withUsage(store.saveComposite(input))
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas/actions/:id`,
    async (req): Promise<CompositeActionUsage> => {
      await options.admitted(req)
      const id = req.params.id as string
      if (!find(id)) throw new HttpError(404, 'Esa acción no existe')
      const input = await checked(req)
      if (input.id !== id) throw new HttpError(400, 'El id de una acción no cambia')
      return withUsage(store.saveComposite(input))
    },
    PUBLIC,
  )

  router.delete(
    `${base}/canvas/actions/:id`,
    async (req): Promise<{ removed: true }> => {
      await options.admitted(req)
      const id = req.params.id as string
      const users = compositeUsedBy(id, store.list())
      if (users.length) {
        const names = users.map((pipeline) => `«${pipeline.name}»`).join(', ')
        throw new HttpError(409, `Se usa en ${users.length}: ${names}. Quítala de ellas antes.`)
      }
      if (!store.removeComposite(id)) throw new HttpError(404, 'Esa acción no existe')
      return { removed: true }
    },
    PUBLIC,
  )
}
