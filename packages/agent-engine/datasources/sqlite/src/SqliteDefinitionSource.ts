import {
  AgentDoc,
  ConditionDoc,
  type ConditionsDoc,
  type DefinitionSource,
  EventDoc,
  type Located,
  PipelineDoc,
  type PoliciesDoc,
  PolicyDoc,
  SourceDoc,
  type SourceDocs,
  StepsDoc,
} from '@ia-flow/agent-engine-definitions'
import { z } from 'zod'
import { migrate } from './migrations.js'
import type { SqliteDatabase } from './SqliteDatabase.js'

/**
 * El schema de cada clase de documento. La columna `kind` no tiene CHECK: una clase nueva se suma
 * acá, sin migración. Las condiciones y las políticas con nombre van una por fila, con su `id`
 * (`ConditionDoc`, `PolicyDoc`): al leer, cada una es un archivo de condiciones o de políticas.
 * Los pasos guardados (`steps`) también, uno por fila: el engine no los lee.
 */
const DOC_SCHEMAS = {
  source: SourceDoc,
  agent: AgentDoc,
  pipeline: PipelineDoc,
  event: EventDoc,
  condition: ConditionDoc,
  policy: PolicyDoc,
  steps: StepsDoc,
} as const

export type DefinitionKind = keyof typeof DOC_SCHEMAS

/** El documento de la fuente (`source`) es uno solo: va con este id. */
const SOURCE_DOC_ID = 'source'

/** Los documentos de una fuente, sin su ubicación: lo que se siembra con `replaceAll`. */
export interface DefinitionDocs {
  source?: SourceDoc
  agents?: AgentDoc[]
  pipelines?: PipelineDoc[]
  events?: EventDoc[]
  conditions?: ConditionDoc[]
  policies?: PolicyDoc[]
  steps?: StepsDoc[]
}

/**
 * Los documentos de `docs` como se guardan: los de sus archivos de condiciones y de políticas, uno
 * por id. Lo que `source` declara adentro (`source.conditions`, `source.policies`) se queda ahí.
 */
export function definitionDocsOf(docs: SourceDocs): DefinitionDocs {
  const conditions = (docs.conditions ?? []).flatMap(({ doc }) =>
    Object.entries(doc.conditions).map(([id, node]) => ({ ...node, id }) as ConditionDoc),
  )
  const policies = (docs.policies ?? []).flatMap(({ doc }) =>
    Object.entries(doc.policies).map(([id, node]) => ({ ...node, id })),
  )
  return {
    source: docs.source.doc,
    agents: docs.agents.map(({ doc }) => doc),
    pipelines: docs.pipelines.map(({ doc }) => doc),
    ...(docs.events ? { events: docs.events.map(({ doc }) => doc) } : {}),
    ...(conditions.length > 0 ? { conditions } : {}),
    ...(policies.length > 0 ? { policies } : {}),
    ...(docs.steps?.length ? { steps: docs.steps.map(({ doc }) => doc) } : {}),
  }
}

/** Una escritura que exige que la fuente siga en el `rev` que leyó quien escribe. */
export interface WriteOptions {
  ifRev?: number
}

/** El `rev` de la fuente cambió desde que se leyó: alguien más escribió en el medio. */
export class RevConflictError extends Error {
  constructor(
    readonly sourceId: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`${sourceId}: la fuente va en el rev ${actual}, no en el ${expected}`)
    this.name = 'RevConflictError'
  }
}

/** Lo que necesita quien edita las definiciones (la API de bloques del runner). */
export interface DefinitionWriter {
  /** Crea o reemplaza un documento; devuelve el `rev` nuevo. */
  put(sourceId: string, kind: DefinitionKind, doc: unknown, options?: WriteOptions): number
  /** Borra un documento; devuelve el `rev` (no sube si no existía). */
  remove(sourceId: string, kind: DefinitionKind, id: string, options?: WriteOptions): number
  /** Reemplaza la fuente entera (sembrarla desde una plantilla); devuelve el `rev` nuevo. */
  replaceAll(sourceId: string, docs: DefinitionDocs, options?: WriteOptions): number
  /** Las fuentes que tienen algo escrito, por id. */
  sources(): string[]
}

const location = (sourceId: string, kind: string, id: string) => `sqlite:${sourceId}/${kind}/${id}`

function validate<K extends DefinitionKind>(
  where: string,
  kind: K,
  doc: unknown,
): z.infer<(typeof DOC_SCHEMAS)[K]> {
  const parsed = DOC_SCHEMAS[kind].safeParse(doc)
  if (!parsed.success) throw new Error(`${where}: inválido\n${z.prettifyError(parsed.error)}`)
  return parsed.data as z.infer<(typeof DOC_SCHEMAS)[K]>
}

/** Un documento por escribir, validado; el error dice qué documento de qué fuente es. */
function checked(sourceId: string, kind: DefinitionKind, doc: unknown): { id?: string } {
  const id = (doc as { id?: unknown } | null)?.id
  const where = location(sourceId, kind, kind === 'source' ? SOURCE_DOC_ID : String(id ?? '?'))
  return validate(where, kind, doc)
}

/** El id con que se guarda un documento: el suyo, salvo el de la fuente, que es uno solo. */
function docId(kind: DefinitionKind, doc: { id?: string }): string {
  return kind === 'source' ? SOURCE_DOC_ID : (doc.id as string)
}

/**
 * Las definiciones de varias fuentes en SQLite (tablas `definition_docs` y `definition_revs`): un
 * documento por fila, en JSON, y un `rev` por fuente que sube con cada escritura. Es la segunda
 * implementación de `DefinitionSource`, además del YAML: `source(id)` da la fuente que lee el
 * engine (`DefinitionPipelineSource` la recarga cuando cambia el `rev`), y los métodos de
 * `DefinitionWriter` la editan.
 *
 * Al escribir sólo valida cada documento con su schema; que la fuente entera arme (referencias,
 * ciclos, campos de los `when`) lo valida quien escribe, antes, con `SourceBuilder`. El orden de
 * los documentos es el de su primera escritura (`rowid`): reemplazar uno no lo mueve.
 */
export class SqliteDefinitionSource implements DefinitionWriter {
  constructor(private readonly db: SqliteDatabase) {
    migrate(this.db)
  }

  /** La fuente `sourceId` como la lee el engine. Si no tiene nada escrito, está vacía. */
  source(sourceId: string): DefinitionSource {
    return {
      version: () => String(this.rev(sourceId)),
      read: () => this.read(sourceId),
    }
  }

  rev(sourceId: string): number {
    const row = this.db
      .prepare('SELECT rev FROM definition_revs WHERE source_id = ?')
      .get(sourceId) as { rev: number } | undefined | null
    return row?.rev ?? 0
  }

  sources(): string[] {
    return (
      this.db.prepare('SELECT source_id FROM definition_revs ORDER BY source_id').all() as {
        source_id: string
      }[]
    ).map((row) => row.source_id)
  }

  put(sourceId: string, kind: DefinitionKind, doc: unknown, options: WriteOptions = {}): number {
    const valid = checked(sourceId, kind, doc)
    return this.write(sourceId, options, () => this.upsert(sourceId, kind, valid))
  }

  remove(sourceId: string, kind: DefinitionKind, id: string, options: WriteOptions = {}): number {
    return this.write(sourceId, options, () => {
      const deleted = this.db
        .prepare('DELETE FROM definition_docs WHERE source_id = ? AND kind = ? AND id = ?')
        .run(sourceId, kind, id) as { changes?: number | bigint }
      return Number(deleted.changes ?? 0) > 0
    })
  }

  replaceAll(sourceId: string, docs: DefinitionDocs, options: WriteOptions = {}): number {
    const lists: [DefinitionKind, unknown[]][] = [
      ['source', docs.source ? [docs.source] : []],
      ['agent', docs.agents ?? []],
      ['pipeline', docs.pipelines ?? []],
      ['event', docs.events ?? []],
      ['condition', docs.conditions ?? []],
      ['policy', docs.policies ?? []],
      ['steps', docs.steps ?? []],
    ]
    const rows = lists.flatMap(([kind, list]) =>
      list.map((doc) => [kind, checked(sourceId, kind, doc)] as const),
    )
    return this.write(sourceId, options, () => {
      this.db.prepare('DELETE FROM definition_docs WHERE source_id = ?').run(sourceId)
      for (const [kind, doc] of rows) this.upsert(sourceId, kind, doc)
      return true
    })
  }

  /** Los documentos de la fuente, validados de nuevo: lo guardado pudo quedar viejo para el schema. */
  private read(sourceId: string): SourceDocs {
    const rows = this.db
      .prepare('SELECT kind, id, doc_json FROM definition_docs WHERE source_id = ? ORDER BY rowid')
      .all(sourceId) as { kind: string; id: string; doc_json: string }[]
    const of = <K extends DefinitionKind>(kind: K) =>
      rows
        .filter((row) => row.kind === kind)
        .map((row): Located<z.infer<(typeof DOC_SCHEMAS)[K]>> => {
          const path = location(sourceId, kind, row.id)
          return { path, doc: validate(path, kind, JSON.parse(row.doc_json)) }
        })
    const [source] = of('source')
    const events = of('event')
    const steps = of('steps')
    // Cada condición y cada política, un archivo de un solo id: un error dice qué bloque es.
    const conditions = of('condition').map(
      ({ path, doc: { id, ...node } }): Located<ConditionsDoc> => ({
        path,
        doc: { conditions: { [id]: node as ConditionsDoc['conditions'][string] } },
      }),
    )
    const policies = of('policy').map(
      ({ path, doc: { id, ...node } }): Located<PoliciesDoc> => ({
        path,
        doc: { policies: { [id]: node } },
      }),
    )
    return {
      id: sourceId,
      source: source ?? { path: location(sourceId, 'source', SOURCE_DOC_ID), doc: {} },
      agents: of('agent'),
      pipelines: of('pipeline'),
      ...(events.length > 0 ? { events } : {}),
      ...(conditions.length > 0 ? { conditions } : {}),
      ...(policies.length > 0 ? { policies } : {}),
      ...(steps.length > 0 ? { steps } : {}),
    }
  }

  private upsert(sourceId: string, kind: DefinitionKind, doc: { id?: string }): boolean {
    this.db
      .prepare(
        `INSERT INTO definition_docs (source_id, kind, id, doc_json, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (source_id, kind, id) DO UPDATE
           SET doc_json = excluded.doc_json, updated_at = excluded.updated_at`,
      )
      .run(sourceId, kind, docId(kind, doc), JSON.stringify(doc), new Date().toISOString())
    return true
  }

  /**
   * Corre `change` en una transacción que toma la escritura de entrada (`BEGIN IMMEDIATE`): el
   * `rev` que se compara con `ifRev` no puede cambiar antes del commit. Si `change` cambió algo,
   * el `rev` sube en la misma transacción.
   */
  private write(sourceId: string, options: WriteOptions, change: () => boolean): number {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.rev(sourceId)
      if (options.ifRev !== undefined && options.ifRev !== current) {
        throw new RevConflictError(sourceId, options.ifRev, current)
      }
      const next = change() ? current + 1 : current
      if (next !== current) {
        this.db
          .prepare(
            `INSERT INTO definition_revs (source_id, rev) VALUES (?, ?)
             ON CONFLICT (source_id) DO UPDATE SET rev = excluded.rev`,
          )
          .run(sourceId, next)
      }
      this.db.exec('COMMIT')
      return next
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
