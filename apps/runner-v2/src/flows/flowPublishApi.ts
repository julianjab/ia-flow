/**
 * Publicar un flujo como PR al repo de config de la organización, en dos pasos: el preview dice qué
 * archivos cambian contra la rama base (y en qué commit se miró), y publicar abre la PR desde una
 * rama nueva con la identidad del runner, sólo si la base sigue en ese commit.
 */
import {
  type FlowCatalog,
  type FlowPublishPreview,
  FlowPublishPreviewRequestSchema,
  FlowPublishRequestSchema,
  type FlowPublishResult,
} from '@ia-flow/shared'
import type { z } from 'zod'
import { type ApiRouter, HttpError } from '../http/ApiRouter.js'
import type { ConfigRepo } from './configRepo.js'
import type { FlowStore } from './FlowStore.js'
import type { FlowRunner } from './flowConfig.js'
import { flowExport } from './flowFiles.js'
import { flowWrites, PublishConflict, previewPublish, publishFlow } from './publishFlow.js'

export interface FlowPublishApiOptions {
  store: FlowStore
  catalog: () => Promise<FlowCatalog>
  runner: FlowRunner
  /** La carpeta del `runner.yaml` en disco: de ahí salen las rutas dentro del repo. */
  root: string
  repo: ConfigRepo
  log: (line: string) => void
  now?: () => Date
}

async function body<T extends z.ZodType>(req: { json(): Promise<unknown> }, schema: T) {
  const parsed = schema.safeParse(await req.json())
  if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
  return parsed.data as z.infer<T>
}

/** Un 4xx de GitHub dice algo de lo pedido (el repo, la rama, el permiso): se muestra tal cual. */
function fromGithub(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (error instanceof PublishConflict) throw new HttpError(409, error.message)
  const status = (error as { status?: number }).status
  const message = (error as Error).message
  if (status === 404) throw new HttpError(422, `El runner no ve ese repo o esa rama: ${message}`)
  if (status === 403 || status === 401) {
    throw new HttpError(422, `El runner no puede escribir en ese repo: ${message}`)
  }
  if (status && status < 500) throw new HttpError(422, message)
  throw error
}

export function registerFlowPublishRoutes(router: ApiRouter, options: FlowPublishApiOptions): void {
  const { store, runner, repo } = options

  const writesOf = async (id: string, path: string) => {
    const flow = store.get(id)
    if (!flow) throw new HttpError(404, 'Ese flujo no existe')
    const exported = flowExport(runner, flow, await options.catalog())
    if (!exported.project || !exported.dir) {
      throw new HttpError(
        422,
        'El flujo no lee el board de un proyecto de la config: no hay a qué carpeta proponerle cambios',
      )
    }
    try {
      return {
        flow,
        writes: flowWrites(
          { path },
          { root: options.root, dir: exported.dir, project: exported.project },
          exported.files,
          exported.removed,
        ),
      }
    } catch (error) {
      throw new HttpError(422, (error as Error).message)
    }
  }

  router.post('/api/flows/:id/publish/preview', async (req): Promise<FlowPublishPreview> => {
    const { target } = await body(req, FlowPublishPreviewRequestSchema)
    const { writes } = await writesOf(req.params.id as string, target.path)
    return previewPublish(repo, target, writes).catch(fromGithub)
  })

  router.post('/api/flows/:id/publish', async (req): Promise<FlowPublishResult> => {
    const request = await body(req, FlowPublishRequestSchema)
    const { flow, writes } = await writesOf(req.params.id as string, request.target.path)
    const now = options.now?.() ?? new Date()
    const pr = await publishFlow(repo, request, writes, { name: flow.name, now }).catch(fromGithub)
    options.log(`flujo «${flow.name}» propuesto en ${request.target.repo}#${pr.number}`)
    // La próxima PR de este flujo sale al mismo lugar.
    const { id, created_at: _created, updated_at: _updated, ...input } = flow
    const saved = store.update(id, { ...input, publish_target: request.target }) ?? flow
    return { ...pr, flow: saved }
  })
}
