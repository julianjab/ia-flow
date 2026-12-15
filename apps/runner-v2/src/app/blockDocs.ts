/**
 * Los bloques de la fuente de un ámbito sobre sus `SourceDocs`: qué documento es cada clase de
 * bloque, aplicar un borrador (poner o sacar bloques), el índice, los flujos implícitos de un
 * agente y el export en YAML. Puro: leer y escribir la base es de `ScopeBlocks`.
 */
import type { DefinitionKind } from '@ia-flow/agent-engine-datasource-sqlite'
import {
  AgentDoc,
  EventDoc,
  type Located,
  PipelineDoc,
  SourceDoc,
  type SourceDocs,
} from '@ia-flow/agent-engine-definitions'
import {
  type BlockKind,
  type BlockSummary,
  type ImplicitFlow,
  SOURCE_BLOCK_ID,
} from '@ia-flow/shared'
import { stringify } from 'yaml'

/** Lo que se usa del schema estricto de un documento (`definitions`). */
export interface StrictSchema {
  safeParse(input: unknown): StrictParse
}

export type StrictParse =
  | { success: true; data: unknown }
  | {
      success: false
      error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }
    }

/** Cada clase de bloque: con qué `kind` se guarda, su schema estricto y su carpeta en el export.
 *  Una clase nueva (condiciones, políticas: T186) es una entrada más. */
export const BLOCK_KINDS = {
  agents: { store: 'agent', schema: AgentDoc, folder: 'agents' },
  flows: { store: 'pipeline', schema: PipelineDoc, folder: 'pipelines' },
  events: { store: 'event', schema: EventDoc, folder: 'events' },
  source: { store: 'source', schema: SourceDoc, folder: undefined },
} as const satisfies Record<
  BlockKind,
  { store: DefinitionKind; schema: StrictSchema; folder: string | undefined }
>

type ListKind = Exclude<BlockKind, 'source'>
const LISTS = { agents: 'agents', flows: 'pipelines', events: 'events' } as const satisfies Record<
  ListKind,
  keyof SourceDocs
>

/** Un cambio de un borrador: poner un documento (ya validado con su schema) o sacarlo. */
export type DocChange =
  | { op: 'put'; kind: BlockKind; id: string; doc: unknown }
  | { op: 'delete'; kind: BlockKind; id: string }

/** Dónde está un bloque, como lo dicen los errores del `SourceBuilder` (`agents/reviewer: …`). */
export const blockPath = (kind: BlockKind, id: string): string => `${kind}/${id}`

type AnyDoc = { id?: string } & Record<string, unknown>

function listOf(docs: SourceDocs, kind: ListKind): Located<AnyDoc>[] {
  return (docs[LISTS[kind]] ?? []) as Located<AnyDoc>[]
}

/** Los documentos de la fuente con su ubicación como bloque: así un error dice qué bloque es. */
export function relocated(docs: SourceDocs): SourceDocs {
  const at = <T extends { id?: string }>(kind: ListKind, list: Located<T>[] = []) =>
    list.map(({ doc }) => ({ path: blockPath(kind, doc.id as string), doc }))
  return {
    id: docs.id,
    source: { path: blockPath('source', SOURCE_BLOCK_ID), doc: docs.source.doc },
    agents: at('agents', docs.agents),
    pipelines: at('flows', docs.pipelines),
    ...(docs.events ? { events: at('events', docs.events) } : {}),
    // Las condiciones y políticas con nombre guardadas aparte (una por fila) todavía no son una
    // clase de bloque de la API: viajan con su ruta, para que un `ref` o una `policy` las vea.
    ...(docs.conditions ? { conditions: docs.conditions } : {}),
    ...(docs.policies ? { policies: docs.policies } : {}),
  }
}

/** El documento de un bloque, o `undefined` si no está. */
export function findDoc(docs: SourceDocs, kind: BlockKind, id: string): AnyDoc | undefined {
  if (kind === 'source') return id === SOURCE_BLOCK_ID ? (docs.source.doc as AnyDoc) : undefined
  return listOf(docs, kind).find(({ doc }) => doc.id === id)?.doc
}

/** `docs` con los cambios aplicados, en orden. Uno nuevo va al final; uno que reemplaza, en su
 *  lugar (como la base: `rowid`). Sacar el de la fuente lo deja vacío. */
export function withChanges(docs: SourceDocs, changes: readonly DocChange[]): SourceDocs {
  let next = relocated(docs)
  for (const change of changes) {
    if (change.kind === 'source') {
      const doc = change.op === 'put' ? (change.doc as SourceDocs['source']['doc']) : {}
      next = { ...next, source: { path: next.source.path, doc } }
      continue
    }
    const list = listOf(next, change.kind).filter(({ doc }) => doc.id !== change.id)
    if (change.op === 'put') {
      const located = { path: blockPath(change.kind, change.id), doc: change.doc as AnyDoc }
      const at = listOf(next, change.kind).findIndex(({ doc }) => doc.id === change.id)
      list.splice(at < 0 ? list.length : at, 0, located)
    }
    next = { ...next, [LISTS[change.kind]]: list }
  }
  return next
}

/** El índice de la fuente: cada bloque con su nombre, si tiene. */
export function blockIndex(docs: SourceDocs): BlockSummary['blocks'] {
  const entries = (kind: ListKind) =>
    listOf(docs, kind).map(({ doc }) => ({
      kind,
      id: doc.id as string,
      ...(typeof doc.name === 'string' ? { name: doc.name } : {}),
    }))
  return [
    { kind: 'source' as const, id: SOURCE_BLOCK_ID },
    ...entries('agents'),
    ...entries('flows'),
    ...entries('events'),
  ]
}

/** Las salidas que declara un agente: las de `exits` (o `routes`, la forma vieja); sin ninguna,
 *  `done`. */
export function exitsOf(agent: AgentDoc): string[] {
  const names = Object.keys(agent.exits ?? agent.routes ?? {})
  return names.length > 0 ? names : ['done']
}

/** Si algún nodo de `node` es un paso `{ agent: <id> }` (también dentro de un grupo o un destino). */
function mentionsAgent(node: unknown, agentId: string): boolean {
  if (Array.isArray(node)) return node.some((item) => mentionsAgent(item, agentId))
  if (!node || typeof node !== 'object') return false
  const record = node as Record<string, unknown>
  if (record.agent === agentId) return true
  return Object.values(record).some((value) => mentionsAgent(value, agentId))
}

/** Si la pipeline reclama la salida `exit` del agente: en `outcomes` (`<agente>.<salida>`, o
 *  `<salida>` si el agente es un paso suyo), en `routes.<agente>.routes`, o escucha su evento. */
function claims(pipeline: PipelineDoc, agentId: string, exit: string): boolean {
  const outcomes = Object.keys(pipeline.outcomes ?? {})
  if (outcomes.includes(`${agentId}.${exit}`)) return true
  if (outcomes.includes(exit) && mentionsAgent(pipeline.do, agentId)) return true
  if (pipeline.routes?.[agentId]?.routes?.[exit] !== undefined) return true
  return pipeline.on.includes(`agent.${agentId}.${exit}`)
}

/**
 * Los flujos implícitos de las salidas de un agente: por cada salida, el evento que publica el
 * engine al tomarla (`agent.<id>.<salida>`), si trae su `default` (lo que corre si nadie la
 * reclama: `DefaultFlowsSource` del core) y qué flujos de la fuente la reclaman.
 */
export function implicitFlows(docs: SourceDocs, agent: AgentDoc): ImplicitFlow[] {
  return exitsOf(agent).map((exit) => ({
    exit,
    event: `agent.${agent.id}.${exit}`,
    has_default: agent.exits?.[exit]?.default !== undefined,
    claimed_by: docs.pipelines
      .filter(({ doc }) => claims(doc, agent.id, exit))
      .map(({ doc }) => doc.id),
  }))
}

/** La fuente en YAML, con el layout de un proyecto. */
export function exportFiles(docs: SourceDocs): Record<string, string> {
  const files: Record<string, string> = { 'source.yaml': stringify(docs.source.doc) }
  for (const kind of ['agents', 'flows', 'events'] as const) {
    for (const { doc } of listOf(docs, kind)) {
      files[`${BLOCK_KINDS[kind].folder}/${doc.id}.yaml`] = stringify(doc)
    }
  }
  return files
}
