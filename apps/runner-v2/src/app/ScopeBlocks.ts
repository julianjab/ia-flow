/**
 * Los bloques de la fuente de un ámbito (T180 B4): leerlos, guardarlos y borrarlos con la
 * validación en tres pasos del plan (§3), validar un borrador sin guardar y exportar. Guardar sube
 * el `rev` de la fuente, y la fuente montada (`DefinitionPipelineSource`) se rearma en el próximo
 * evento: la siguiente corrida ya usa lo guardado, sin reiniciar. La API es `blocksApi.ts`.
 */
import { type DefinitionWriter, RevConflictError } from '@ia-flow/agent-engine-datasource-sqlite'
import type {
  AgentDoc,
  Catalogs,
  DefinitionSource,
  SourceDocs,
} from '@ia-flow/agent-engine-definitions'
import {
  type BlockExport,
  type BlockKind,
  type BlockProblem,
  type BlockRead,
  type BlockSummary,
  type SaveBlockResult,
  SOURCE_BLOCK_ID,
  type ValidateResult,
} from '@ia-flow/shared'
import type { AppScopeStore, ScopeKey } from './AppScope.js'
import { sourceIdOf } from './AppScope.js'
import {
  BLOCK_KINDS,
  blockIndex,
  type DocChange,
  exportFiles,
  findDoc,
  implicitFlows,
  withChanges,
} from './blockDocs.js'
import { type ExtraValidation, sourceProblems, strictProblems } from './blockProblems.js'
import { forgedEmits } from './scopeEmits.js'

/** Las definiciones de los ámbitos, como las edita la API de bloques. */
export interface BlockDefinitions extends Pick<DefinitionWriter, 'put' | 'remove'> {
  rev(sourceId: string): number
  source(sourceId: string): DefinitionSource
}

export interface ScopeBlocksOptions {
  definitions: BlockDefinitions
  /** Los del runner: con lo que se arma cada fuente. */
  catalogs: Catalogs
  /** Qué ámbitos tienen el flujo prendido: los demás no tienen bloques (404). */
  scopes: Pick<AppScopeStore, 'get'>
  /** Lo que el runner valida además del `SourceBuilder` (la config de cada provider). */
  validate?: ExtraValidation
  /** Cuántas ejecuciones esperan pausadas en pipelines de la fuente `sourceId`. */
  pausedRuns?: (sourceId: string) => number
}

/** Por qué no se pudo: el status HTTP que le corresponde y, en un 422, los problemas. */
export class BlockError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 422,
    message: string,
    readonly problems: BlockProblem[] = [],
  ) {
    super(message)
    this.name = 'BlockError'
  }
}

const errorsIn = (problems: BlockProblem[]) => problems.filter((p) => p.severity === 'error')

export class ScopeBlocks {
  constructor(private readonly opts: ScopeBlocksOptions) {}

  /** El índice de la fuente, su `rev` y sus problemas de ahora. */
  index(key: ScopeKey): BlockSummary {
    const sourceId = this.sourceOf(key)
    const docs = this.docsOf(sourceId)
    return {
      source_id: sourceId,
      rev: this.opts.definitions.rev(sourceId),
      blocks: blockIndex(docs),
      problems: this.problems(docs),
    }
  }

  /** Un bloque y el `rev` de la fuente. `expand`, en un agente: los flujos implícitos de sus
   *  salidas. */
  block(key: ScopeKey, kind: BlockKind, id: string, expand = false): BlockRead {
    const sourceId = this.sourceOf(key)
    const docs = this.docsOf(sourceId)
    const doc = findDoc(docs, kind, id)
    if (!doc) throw new BlockError(404, `${sourceId}: no hay un bloque ${kind}/${id}`)
    return {
      kind,
      id,
      rev: this.opts.definitions.rev(sourceId),
      doc,
      ...(expand && kind === 'agents'
        ? { implicit_flows: implicitFlows(docs, doc as unknown as AgentDoc) }
        : {}),
    }
  }

  /** Guarda un bloque (lo crea o lo reemplaza entero). 409 si la fuente ya no está en `ifRev`;
   *  422 si el documento (paso 1) o la fuente con él (paso 2) no pasan. */
  save(key: ScopeKey, kind: BlockKind, id: string, doc: unknown, ifRev: number): SaveBlockResult {
    const docId = (doc as { id?: unknown }).id
    if (kind !== 'source' && docId !== undefined && docId !== id) {
      throw new BlockError(
        400,
        `el id del documento ("${String(docId)}") no es el de la ruta ("${id}")`,
      )
    }
    if (kind === 'source' && id !== SOURCE_BLOCK_ID) {
      throw new BlockError(404, `la fuente tiene un solo documento: source/${SOURCE_BLOCK_ID}`)
    }
    const sourceId = this.sourceOf(key)
    this.assertRev(sourceId, ifRev)
    const full = kind === 'source' ? doc : { ...(doc as object), id }
    this.assertValid(sourceId, [{ op: 'put', kind, id, doc: full }])
    return this.write((writer) => writer.put(sourceId, BLOCK_KINDS[kind].store, full, { ifRev }))
  }

  /** Borra un bloque: 404 si no está; 409 y 422 como `save` (un agente que un flujo usa no se
   *  puede borrar). El de la fuente no se borra. */
  remove(key: ScopeKey, kind: BlockKind, id: string, ifRev: number): SaveBlockResult {
    if (kind === 'source') throw new BlockError(400, 'el documento de la fuente no se borra')
    const sourceId = this.sourceOf(key)
    this.assertRev(sourceId, ifRev)
    if (!findDoc(this.docsOf(sourceId), kind, id)) {
      throw new BlockError(404, `${sourceId}: no hay un bloque ${kind}/${id}`)
    }
    this.assertValid(sourceId, [{ op: 'delete', kind, id }])
    return this.write((writer) => writer.remove(sourceId, BLOCK_KINDS[kind].store, id, { ifRev }))
  }

  /** Un borrador contra la fuente guardada, sin guardar: sus problemas y cuántas ejecuciones
   *  esperan pausadas en esta fuente (una pipeline que cambia de forma no las deja seguir). */
  validate(key: ScopeKey, changes: readonly DocChange[]): ValidateResult {
    const sourceId = this.sourceOf(key)
    const problems = this.check(sourceId, changes)
    return {
      ok: errorsIn(problems).length === 0,
      problems,
      waiting_runs: this.opts.pausedRuns?.(sourceId) ?? 0,
    }
  }

  /** Los documentos de la fuente: los guardados o, con `changes`, con ese borrador aplicado
   *  (lo que arma `validate`). 422 con los problemas si el borrador no pasa. */
  docs(key: ScopeKey, changes?: readonly DocChange[]): SourceDocs {
    const sourceId = this.sourceOf(key)
    if (!changes) return this.docsOf(sourceId)
    const problems = errorsIn(this.check(sourceId, changes))
    if (problems.length > 0) throw new BlockError(422, `${sourceId}: el borrador no pasa`, problems)
    return withChanges(this.docsOf(sourceId), changes)
  }

  /** La fuente en YAML, con el layout de un proyecto. */
  export(key: ScopeKey): BlockExport {
    return { files: exportFiles(this.docsOf(this.sourceOf(key))) }
  }

  private problems(docs: SourceDocs): BlockProblem[] {
    return [...forgedEmits(docs), ...sourceProblems(docs, this.opts.catalogs, this.opts.validate)]
  }

  /** La fuente de un ámbito con el flujo prendido; 404 si no lo tiene. */
  private sourceOf(key: ScopeKey): string {
    if (!this.opts.scopes.get(key)) {
      throw new BlockError(404, `${sourceIdOf(key)} no tiene el flujo prendido`)
    }
    return sourceIdOf(key)
  }

  /** Paso 3, antes de validar: un borrador hecho sobre otra versión se valida contra lo que no
   *  vio. La escritura lo vuelve a comprobar en su transacción. */
  private assertRev(sourceId: string, ifRev: number): void {
    const rev = this.opts.definitions.rev(sourceId)
    if (rev !== ifRev)
      throw new BlockError(409, `${sourceId}: la fuente va en el rev ${rev}, no en el ${ifRev}`)
  }

  /** Pasos 1 y 2: cada documento contra su schema estricto y, si pasan, la fuente entera con los
   *  cambios. */
  private check(sourceId: string, changes: readonly DocChange[]): BlockProblem[] {
    const strict = changes.flatMap((change) =>
      change.op === 'put' ? strictProblems(change.kind, change.id, change.doc) : [],
    )
    if (strict.length > 0) return strict
    return this.problems(withChanges(this.docsOf(sourceId), changes))
  }

  /** 422 con los problemas si `check` encuentra alguno que sea error. */
  private assertValid(sourceId: string, changes: DocChange[]): void {
    const problems = errorsIn(this.check(sourceId, changes))
    if (problems.length > 0) throw new BlockError(422, `${sourceId}: el cambio no pasa`, problems)
  }

  private docsOf(sourceId: string): SourceDocs {
    return this.opts.definitions.source(sourceId).read()
  }

  /** Escribe con `ifRev`: si alguien escribió entre la validación y acá, 409. */
  private write(change: (writer: BlockDefinitions) => number): SaveBlockResult {
    try {
      return { rev: change(this.opts.definitions), problems: [] }
    } catch (error) {
      if (error instanceof RevConflictError) throw new BlockError(409, error.message)
      throw error
    }
  }
}
