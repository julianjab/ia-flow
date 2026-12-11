/**
 * Las definiciones de un flujo → los archivos de la carpeta de su proyecto, con su ruta relativa a
 * ella. Lo que quedó a mano se copia tal cual está en disco, byte a byte. Lo compilado vuelve al
 * archivo de donde se leyó: si significa lo mismo que lo que había, el archivo sale igual; si
 * cambió, se toca sólo lo que cambió (`patchYaml`), y lo nuevo se escribe en YAML. Así el diff de
 * la config muestra sólo las tarjetas editadas. Puro: leer el archivo entra como parámetro.
 */
import { isAbsolute, relative } from 'node:path'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { FlowFile, ManualPiece } from '@ia-flow/shared'
import { stringify } from 'yaml'
import { alignedAgent, alignedPipeline } from './cards/aligned.js'
import { agentForm, pipelineForm } from './cards/equivalent.js'
import { idsOf } from './flowDefinitions.js'
import type { Definitions } from './loadDefinitions.js'
import { patchYaml } from './patchYaml.js'

export function exportFiles(
  definitions: Definitions,
  manual: ManualPiece[],
  dir: string | undefined,
  raw: (path: string) => string,
  /** Las definiciones como están en disco: de donde salió lo compilado. */
  base?: Definitions,
): FlowFile[] {
  const byHand = { agent: idsOf(manual, 'agent'), pipeline: idsOf(manual, 'pipeline') }
  const read = new Map(
    [...(base?.agents ?? []), ...(base?.pipelines ?? [])].map((located) => [
      located.path,
      located.doc,
    ]),
  )
  // Una definición inline (en `runner.yaml`) no tiene un archivo propio.
  const readable = (path: string) => {
    try {
      return raw(path)
    } catch {
      return undefined
    }
  }
  const compiled = <T extends { id: string }>(
    path: string,
    doc: T,
    form: (doc: T) => string,
    align: (before: T, after: T) => T,
  ) => {
    const before = read.get(path) as T | undefined
    const text = before?.id === doc.id ? readable(path) : undefined
    if (!before || text === undefined) return stringify(doc)
    if (form(before) === form(doc)) return text
    // Lo que significa lo mismo, escrito como estaba: el diff muestra sólo lo editado.
    const aligned = align(before, doc)
    return patchYaml(text, before, form(aligned) === form(doc) ? aligned : doc)
  }
  const file =
    <T extends { id: string }>(
      kind: ManualPiece['kind'],
      form: (doc: T) => string,
      align: (before: T, after: T) => T,
    ) =>
    ({ path, doc }: { path: string; doc: T }): FlowFile => ({
      path: isAbsolute(path) && dir ? relative(dir, path) : path,
      content: byHand[kind].has(doc.id) ? raw(path) : compiled(path, doc, form, align),
    })
  return [
    ...definitions.agents.map(file<AgentDoc>('agent', agentForm, alignedAgent)),
    ...definitions.pipelines.map(file<PipelineDoc>('pipeline', pipelineForm, alignedPipeline)),
  ]
}
