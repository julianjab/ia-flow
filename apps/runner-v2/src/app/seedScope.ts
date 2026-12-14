/**
 * Sembrar la fuente de un ámbito: copiar la plantilla (decisión `t90-herencia` A) a la base. Desde
 * ahí la fuente es de la organización: editarla no toca la plantilla, y una plantilla nueva no la
 * cambia.
 */
import type { DefinitionWriter } from '@ia-flow/agent-engine-datasource-sqlite'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import { type Catalogs, SourceBuilder } from '@ia-flow/agent-engine-definitions'
import type { ProjectTemplate } from '../config/RunnerConfig.js'

export interface SeedOptions {
  sourceId: string
  template: ProjectTemplate
  /** Las `vars` del ámbito: ganan sobre las de la plantilla. */
  vars: Record<string, unknown>
  /** Los del runner: la fuente tiene que armar con lo mismo con que va a correr. */
  catalogs: Catalogs
  writer: Pick<DefinitionWriter, 'replaceAll'>
}

/**
 * Lee la plantilla con las `vars` del ámbito y, si la fuente arma (`SourceBuilder` con los catálogos
 * del runner: una action que nadie trae, un agente que no está, un `when` sobre un campo que el
 * evento no tiene), reemplaza la fuente `sourceId` con sus documentos. Si no arma, tira con el
 * motivo y no escribe nada. Devuelve el `rev` nuevo.
 */
export function seedScope({ sourceId, template, vars, catalogs, writer }: SeedOptions): number {
  const read = new YamlDefinitionSource({ id: sourceId, spec: template.spec(vars) }).read()
  // El `scope.projectId` de la plantilla es el de su carpeta: en la copia, el del ámbito.
  const docs = {
    ...read,
    pipelines: read.pipelines.map((located) => ({
      ...located,
      doc: { ...located.doc, scope: { ...located.doc.scope, projectId: sourceId } },
    })),
  }
  try {
    new SourceBuilder(catalogs).build(docs)
  } catch (error) {
    throw new Error(
      `${sourceId}: la plantilla "${template.name}" no arma — ${(error as Error).message}`,
    )
  }
  return writer.replaceAll(sourceId, {
    source: docs.source.doc,
    agents: docs.agents.map(({ doc }) => doc),
    pipelines: docs.pipelines.map(({ doc }) => doc),
    ...(docs.events ? { events: docs.events.map(({ doc }) => doc) } : {}),
  })
}
