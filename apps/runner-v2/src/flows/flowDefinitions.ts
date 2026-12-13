/**
 * Un flujo → las definiciones que carga el runner: lo compilado de sus tarjetas, más lo que quedó
 * a mano tal como está en la config de su proyecto. Y lo que falla al armarlas: compilar, el
 * schema del engine y cargarlas. Puro: la config del proyecto y los catálogos entran como
 * parámetro.
 */
import {
  type AgentDoc,
  AgentDoc as AgentSchema,
  type Catalogs,
  type PipelineDoc,
  PipelineDoc as PipelineSchema,
} from '@ia-flow/agent-engine-definitions'
import type { FlowCatalog, FlowInput, ManualPiece } from '@ia-flow/shared'
import type { z } from 'zod'
import { compileCards } from './cards/compileCards.js'
import { type Definitions, loadError } from './loadDefinitions.js'

/** Si una acción del catálogo escribe; una que no conoce, sí (como el engine). */
export const writesOf = (catalog: Pick<FlowCatalog, 'actions'>) => (action: string) =>
  catalog.actions.find((known) => known.id === action)?.writes ?? true

export const agentPath = (id: string) => `agents/${id}.yaml`
export const pipelinePath = (id: string) => `pipelines/${id}.yaml`

export const idsOf = (manual: ManualPiece[], kind: ManualPiece['kind']) =>
  new Set(manual.filter((piece) => piece.kind === kind).map((piece) => piece.id))

/** Lo compilado del flujo y, de `base`, lo que quedó a mano. Puede tirar si las tarjetas no
 *  compilan. */
export function flowDefinitions(
  input: FlowInput,
  base: Definitions | undefined,
  writes: (action: string) => boolean,
): Definitions {
  const compiled = compileCards(input.board, writes, {
    ...(input.provider ? { provider: input.provider } : {}),
  })
  const agents = idsOf(input.board.manual, 'agent')
  const pipelines = idsOf(input.board.manual, 'pipeline')
  // Lo compilado vuelve al archivo de donde se leyó: el diff de la config muestra el cambio, no
  // un archivo renombrado.
  const pathIn = (located: Definitions['agents'] | Definitions['pipelines'] | undefined) => {
    const paths = new Map((located ?? []).map(({ path, doc }) => [doc.id, path]))
    return (id: string, fallback: string) => paths.get(id) ?? fallback
  }
  const agentAt = pathIn(base?.agents)
  const pipelineAt = pathIn(base?.pipelines)
  return {
    ...(base?.source ? { source: base.source } : {}),
    // Las condiciones con nombre no se editan desde la web: van tal cual, para los `ref`.
    ...(base?.conditions ? { conditions: base.conditions } : {}),
    agents: [
      ...compiled.agents.map((doc) => ({ path: agentAt(doc.id, agentPath(doc.id)), doc })),
      ...(base?.agents ?? []).filter((located) => agents.has(located.doc.id)),
    ],
    pipelines: [
      ...compiled.pipelines.map((doc) => ({
        path: pipelineAt(doc.id, pipelinePath(doc.id)),
        doc,
      })),
      ...(base?.pipelines ?? []).filter((located) => pipelines.has(located.doc.id)),
    ],
  }
}

function schemaProblems(path: string, result: z.ZodSafeParseResult<unknown>): string[] {
  if (result.success) return []
  return result.error.issues.map((issue) => `${path}: ${issue.path.join('.')} ${issue.message}`)
}

function missingManual(input: FlowInput, base: Definitions | undefined): string[] {
  const ids = {
    agent: new Set((base?.agents ?? []).map((located) => located.doc.id)),
    pipeline: new Set((base?.pipelines ?? []).map((located) => located.doc.id)),
  }
  return input.board.manual
    .filter((piece) => !ids[piece.kind].has(piece.id))
    .map((piece) => `Lo hecho a mano (${piece.kind} ${piece.id}) ya no está en la config`)
}

function repeated(definitions: Definitions): string[] {
  const twice = (ids: string[]) => ids.filter((id, index) => ids.indexOf(id) !== index)
  return [
    ...twice(definitions.agents.map((located) => located.doc.id)).map(
      (id) => `Hay dos agentes ${id}`,
    ),
    ...twice(definitions.pipelines.map((located) => located.doc.id)).map(
      (id) => `Hay dos pipelines ${id}`,
    ),
  ]
}

/** Lo que impide que el runner cargue el flujo; vacío si carga. */
export function flowProblems(
  input: FlowInput,
  context: { base?: Definitions; catalog: FlowCatalog; catalogs: Catalogs; sourceId?: string },
): string[] {
  let definitions: Definitions
  try {
    definitions = flowDefinitions(input, context.base, writesOf(context.catalog))
  } catch (error) {
    return [`No se puede escribir la config: ${(error as Error).message}`]
  }
  const problems = [
    ...missingManual(input, context.base),
    ...repeated(definitions),
    ...definitions.agents.flatMap(({ path, doc }) =>
      schemaProblems(path, AgentSchema.safeParse(doc as AgentDoc)),
    ),
    ...definitions.pipelines.flatMap(({ path, doc }) =>
      schemaProblems(path, PipelineSchema.safeParse(doc as PipelineDoc)),
    ),
  ]
  if (problems.length > 0) return problems
  const error = loadError(definitions, context.catalogs, context.sourceId)
  return error ? [`El runner no la cargaría: ${error}`] : []
}
