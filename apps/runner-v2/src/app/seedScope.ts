/**
 * Sembrar la fuente de un ámbito: copiar la plantilla (decisión `t90-herencia` A) a la base, o —al
 * separar un repo de su Project (`t187-ambito`)— copiar la fuente del Project. Desde ahí la fuente
 * es de la organización: editarla no toca la plantilla ni el Project, y al revés.
 */
import type { DefinitionWriter } from '@ia-flow/agent-engine-datasource-sqlite'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import { type Catalogs, SourceBuilder, type SourceDocs } from '@ia-flow/agent-engine-definitions'
import type { ProjectTemplate } from '../config/RunnerConfig.js'

/** Los documentos de `docs` como los de la fuente `sourceId`: sus pipelines con su
 *  `scope.projectId` (el de la carpeta de la plantilla, o el del Project del que se copian). */
export function rescoped(docs: SourceDocs, sourceId: string): SourceDocs {
  return {
    ...docs,
    id: sourceId,
    pipelines: docs.pipelines.map((located) => ({
      ...located,
      doc: { ...located.doc, scope: { ...located.doc.scope, projectId: sourceId } },
    })),
  }
}

/** La plantilla leída con las `vars` del ámbito (ganan sobre las suyas), como fuente `sourceId`. */
export function templateDocs(
  sourceId: string,
  template: ProjectTemplate,
  vars: Record<string, unknown>,
): SourceDocs {
  return rescoped(
    new YamlDefinitionSource({ id: sourceId, spec: template.spec(vars) }).read(),
    sourceId,
  )
}

/**
 * Arma `docs` con los catálogos del runner (una action que nadie trae, un agente que no está, un
 * `when` sobre un campo que el evento no tiene): si no arma, tira con el motivo. Devuelve sus
 * pipelines, para validar lo que el engine no valida (la config de cada provider).
 */
export function buildScope(docs: SourceDocs, catalogs: Catalogs, what: string) {
  try {
    return new SourceBuilder(catalogs).build(docs).list()
  } catch (error) {
    throw new Error(`${docs.id}: ${what} no arma — ${(error as Error).message}`)
  }
}

/** Reemplaza la fuente `docs.id` de la base con `docs`. Devuelve el `rev` nuevo. */
export function writeScope(writer: Pick<DefinitionWriter, 'replaceAll'>, docs: SourceDocs): number {
  return writer.replaceAll(docs.id, {
    source: docs.source.doc,
    agents: docs.agents.map(({ doc }) => doc),
    pipelines: docs.pipelines.map(({ doc }) => doc),
    ...(docs.events ? { events: docs.events.map(({ doc }) => doc) } : {}),
  })
}
