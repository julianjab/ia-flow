/**
 * La API de los bloques de un ámbito (`packages/shared/src/blocks.ts` es su contrato, T180 B4),
 * bajo `/api/app/installations/:installation/scopes/:kind/:id/…`:
 *
 *   GET    …/blocks                    el índice, el `rev` y los problemas de la fuente
 *   GET    …/:blockKind/:blockId       un bloque (`?expand=1` en un agente: sus flujos implícitos)
 *   PUT    …/:blockKind/:blockId       guardarlo `{ doc, if_rev }`: 400 · 404 · 409 · 422
 *   DELETE …/:blockKind/:blockId?if_rev=N
 *   POST   …/validate                  un borrador, sin guardar
 *   GET    …/export                    la fuente en YAML
 *
 * `blockKind`: `agents`, `flows`, `events`, `conditions`, `policies`, `steps` o `source` (su único
 * id es `source`). Leer pide `read`; escribir y validar, `admin` (`AppAccess.authorize`). Un
 * ámbito sin flujo, 404.
 */
import type { ServerResponse } from 'node:http'
import {
  type BlockExport,
  type BlockKind,
  BlockKindSchema,
  type BlockRead,
  type BlockSummary,
  SaveBlockRequestSchema,
  type SaveBlockResult,
  ValidateRequestSchema,
  type ValidateResult,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError, sendJson } from '../http/ApiRouter.js'
import type { AccessNeed } from './AppAccess.js'
import type { ScopeKey } from './AppScope.js'
import { BlockError, type ScopeBlocks } from './ScopeBlocks.js'

/** Lo que la API usa de `ScopeBlocks`. */
export type ScopeBlocksApi = Pick<
  ScopeBlocks,
  'index' | 'block' | 'save' | 'remove' | 'validate' | 'export'
>

export interface BlocksApiDeps {
  /** Los bloques de este runner; sin la App (o sin bloques), 404. */
  blocks: () => ScopeBlocksApi
  /** El ámbito de la ruta, después de `AppAccess.authorize` con `need`. */
  scope: (req: ApiRequest, need: AccessNeed) => Promise<ScopeKey>
}

const SCOPE = '/api/app/installations/:installation/scopes/:kind/:id'
const PUBLIC = { public: true }

function blockKindOf(req: ApiRequest): BlockKind {
  const kind = BlockKindSchema.safeParse(req.params.blockKind)
  if (!kind.success) {
    throw new HttpError(
      404,
      `no hay bloques "${req.params.blockKind}" (${BlockKindSchema.options.join('|')})`,
    )
  }
  return kind.data
}

function parse<T>(
  schema: { safeParse(input: unknown): { success: boolean; data?: T; error?: unknown } },
  input: unknown,
): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
  return parsed.data as T
}

function ifRevOf(req: ApiRequest): number {
  const raw = req.query.get('if_rev')
  const rev = Number(raw)
  if (raw === null || raw === '' || !Number.isSafeInteger(rev) || rev < 0) {
    throw new HttpError(400, 'falta if_rev (el rev de la fuente que se leyó)')
  }
  return rev
}

/** Corre `handle`; un `BlockError` va con su status (y sus problemas, en un 422). */
export const blockRoute =
  <T>(handle: (req: ApiRequest) => Promise<T>) =>
  async (req: ApiRequest, res: ServerResponse) => {
    try {
      return await handle(req)
    } catch (error) {
      if (!(error instanceof BlockError)) throw error
      if (error.status !== 422) throw new HttpError(error.status, error.message)
      sendJson(res, 422, { error: error.message, problems: error.problems })
      return undefined
    }
  }

export function blocksApi(router: ApiRouter, deps: BlocksApiDeps): void {
  const { scope } = deps

  const route = blockRoute

  router.get(
    `${SCOPE}/blocks`,
    route(async (req): Promise<BlockSummary> => deps.blocks().index(await scope(req, 'read'))),
    PUBLIC,
  )

  router.get(
    `${SCOPE}/export`,
    route(async (req): Promise<BlockExport> => deps.blocks().export(await scope(req, 'read'))),
    PUBLIC,
  )

  router.post(
    `${SCOPE}/validate`,
    route(async (req): Promise<ValidateResult> => {
      const key = await scope(req, 'admin')
      const { changes } = parse(ValidateRequestSchema, await req.json())
      return deps.blocks().validate(key, changes)
    }),
    PUBLIC,
  )

  router.get(
    `${SCOPE}/:blockKind/:blockId`,
    route(async (req): Promise<BlockRead> => {
      const key = await scope(req, 'read')
      const expand = ['1', 'true'].includes(req.query.get('expand') ?? '')
      return deps.blocks().block(key, blockKindOf(req), req.params.blockId as string, expand)
    }),
    PUBLIC,
  )

  router.put(
    `${SCOPE}/:blockKind/:blockId`,
    route(async (req): Promise<SaveBlockResult> => {
      const key = await scope(req, 'admin')
      const kind = blockKindOf(req)
      const body = parse(SaveBlockRequestSchema, await req.json())
      return deps.blocks().save(key, kind, req.params.blockId as string, body.doc, body.if_rev)
    }),
    PUBLIC,
  )

  router.delete(
    `${SCOPE}/:blockKind/:blockId`,
    route(async (req): Promise<SaveBlockResult> => {
      const key = await scope(req, 'admin')
      const kind = blockKindOf(req)
      return deps.blocks().remove(key, kind, req.params.blockId as string, ifRevOf(req))
    }),
    PUBLIC,
  )
}
