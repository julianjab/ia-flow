/**
 * `/api/app/installations/:installation/canvas/conditions`: las condiciones guardadas de la org,
 * para el admin de la instalación (el mismo control que el lienzo). Cada una sale con las pipelines
 * que la usan («se usa en N»): un cambio llega a todas, así que antes de guardarlo se prueba que
 * cada una siga cargando. Las sembradas (`not-echo`) se editan pero no se borran; borrar lo editado
 * de una la devuelve a como venía.
 */
import {
  type CanvasPipeline,
  type SavedCondition,
  type SavedConditionInput,
  SavedConditionInputSchema,
  type SavedConditionsResponse,
  type SavedConditionUsage,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { canvasIssues } from './canvasIssues.js'
import { conditionProblems, mergeConditions, usedBy } from './savedConditions.js'

const PUBLIC = { public: true }

export interface ConditionRoutes {
  base: string
  /** Admin de la instalación de este runner, o tira. */
  admitted: (req: ApiRequest) => Promise<void>
  /** Las que trae el runner. */
  seeded: readonly SavedCondition[]
  store: {
    list(): CanvasPipeline[]
    conditions(): SavedConditionInput[]
    saveCondition(input: SavedConditionInput): SavedConditionInput
    removeCondition(id: string): boolean
  }
  /** Lo que impide que una pipeline cargue con estas condiciones (vacío si carga). */
  problems: (pipeline: CanvasPipeline, conditions: readonly SavedCondition[]) => string[]
  bot: () => string | undefined
}

export function registerConditionRoutes(router: ApiRouter, options: ConditionRoutes): void {
  const { base, store } = options
  const all = () => mergeConditions(options.seeded, store.conditions())
  const withUsage = (condition: SavedCondition): SavedConditionUsage => ({
    ...condition,
    used_by: usedBy(condition.id, store.list(), all()),
  })

  /** El body validado, o 400/422: sus propios problemas y los de cada pipeline que la usa. */
  const checked = async (req: ApiRequest): Promise<SavedConditionInput> => {
    const parsed = SavedConditionInputSchema.safeParse(await req.json())
    if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
    const next = mergeConditions(options.seeded, [
      ...store.conditions().filter((input) => input.id !== parsed.data.id),
      parsed.data,
    ])
    const own = conditionProblems(parsed.data, next)
    if (own.length) throw new HttpError(422, own.join(' · '))
    const broken = store
      .list()
      .filter((pipeline) => usedBy(parsed.data.id, [pipeline], next).length > 0)
      .flatMap((pipeline) =>
        options.problems(pipeline, next).map((problem) => `«${pipeline.name}»: ${problem}`),
      )
    if (broken.length) throw new HttpError(422, broken.join(' · '))
    return parsed.data
  }

  router.get(
    `${base}/canvas/conditions`,
    async (req): Promise<SavedConditionsResponse> => {
      await options.admitted(req)
      const bot = options.bot()
      return { conditions: all().map(withUsage), ...(bot ? { bot } : {}) }
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas/conditions`,
    async (req): Promise<SavedConditionUsage> => {
      await options.admitted(req)
      const input = await checked(req)
      if (all().some((condition) => condition.id === input.id)) {
        throw new HttpError(409, `Ya hay una condición «${input.id}»`)
      }
      store.saveCondition(input)
      return withUsage(all().find((condition) => condition.id === input.id) as SavedCondition)
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas/conditions/:id`,
    async (req): Promise<SavedConditionUsage> => {
      await options.admitted(req)
      const id = req.params.id as string
      if (!all().some((condition) => condition.id === id)) {
        throw new HttpError(404, 'Esa condición no existe')
      }
      const input = await checked(req)
      if (input.id !== id) throw new HttpError(400, 'El id de una condición no cambia')
      store.saveCondition(input)
      return withUsage(all().find((condition) => condition.id === id) as SavedCondition)
    },
    PUBLIC,
  )

  router.delete(
    `${base}/canvas/conditions/:id`,
    async (req): Promise<{ removed: true }> => {
      await options.admitted(req)
      const id = req.params.id as string
      const seeded = options.seeded.some((condition) => condition.id === id)
      const users = usedBy(id, store.list(), all())
      if (!seeded && users.length) {
        const names = users.map((pipeline) => `«${pipeline.name}»`).join(', ')
        throw new HttpError(409, `Se usa en ${users.length}: ${names}. Quítala de ellas antes.`)
      }
      if (!store.removeCondition(id)) {
        throw new HttpError(
          seeded ? 400 : 404,
          seeded ? 'La trae el runner: se edita, pero no se borra' : 'Esa condición no existe',
        )
      }
      return { removed: true }
    },
    PUBLIC,
  )
}
