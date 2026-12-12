/**
 * `/api/app/installations/:installation/hooks`: las fuentes de webhook genérico, para el admin de
 * la instalación (el mismo control que el lienzo). El secreto sólo sale en la respuesta de crear
 * y de regenerar; la lista nunca lo trae.
 */
import {
  HOOK_SOURCE_NAME,
  type HookSecretResponse,
  type HookSource,
  HookSourceInputSchema,
  type HookSourcesResponse,
} from '@ia-flow/shared'
import type { HookSources, StoredHookSource } from '../../events/hooks/HookSources.js'
import { type ApiRequest, type ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { canvasIssues } from './canvasIssues.js'

const PUBLIC = { public: true }

export interface HookSourceRoutes {
  base: string
  installation: number
  /** Admin de la instalación de este runner, o tira. */
  admitted: (req: ApiRequest) => Promise<void>
  sources: () => HookSources
  log: (line: string) => void
}

export function registerHookSourceRoutes(router: ApiRouter, options: HookSourceRoutes): void {
  const { base } = options
  const wire = (source: StoredHookSource): HookSource => ({
    ...source,
    path: `/hooks/${options.installation}/${source.name}`,
  })
  const named = (req: ApiRequest) => {
    const name = req.params.name as string
    if (!HOOK_SOURCE_NAME.test(name)) throw new HttpError(400, 'Ese no es un nombre de fuente')
    return name
  }

  router.get(
    `${base}/hooks`,
    async (req): Promise<HookSourcesResponse> => {
      await options.admitted(req)
      return { sources: options.sources().list().map(wire) }
    },
    PUBLIC,
  )

  router.post(
    `${base}/hooks`,
    async (req): Promise<HookSecretResponse> => {
      await options.admitted(req)
      const parsed = HookSourceInputSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
      if (options.sources().get(parsed.data.name)) {
        throw new HttpError(409, `Ya hay una fuente «${parsed.data.name}»`)
      }
      const { source, secret } = options.sources().create(parsed.data)
      options.log(`hooks: fuente «${source.name}» creada`)
      return { source: wire(source), secret }
    },
    PUBLIC,
  )

  router.post(
    `${base}/hooks/:name/secret`,
    async (req): Promise<HookSecretResponse> => {
      await options.admitted(req)
      const rotated = options.sources().rotate(named(req))
      if (!rotated) throw new HttpError(404, 'Esa fuente no existe')
      options.log(`hooks: secreto de «${rotated.source.name}» regenerado`)
      return { source: wire(rotated.source), secret: rotated.secret }
    },
    PUBLIC,
  )

  router.delete(
    `${base}/hooks/:name`,
    async (req) => {
      await options.admitted(req)
      if (!options.sources().remove(named(req))) throw new HttpError(404, 'Esa fuente no existe')
      options.log(`hooks: fuente «${named(req)}» borrada`)
      return { ok: true }
    },
    PUBLIC,
  )
}
