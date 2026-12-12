/**
 * Los archivos de la config que escribe un flujo, contra las definiciones en disco del proyecto que
 * lee su board: lo que da el export y lo que publica una PR.
 */
import type { FlowCatalog, FlowInput } from '@ia-flow/shared'
import { HttpError } from '../http/ApiRouter.js'
import { exportFiles } from './exportFlow.js'
import type { FlowRunner } from './flowConfig.js'
import { flowDefinitions, writesOf } from './flowDefinitions.js'
import type { Definitions } from './loadDefinitions.js'

const CONFIG_FILE = /(^|[/\\])(runner|project)(\.[\w-]+)?\.ya?ml$/

/** Las definiciones en disco del proyecto que lee la fuente del flujo, si hay uno. */
export function baseOf(runner: FlowRunner, input: FlowInput) {
  const project = runner.config.projectOf(input.source)
  if (!project) return {}
  try {
    return { project, base: runner.config.definitions(project) }
  } catch (error) {
    throw new HttpError(
      422,
      `La config del proyecto ${project} no se lee: ${(error as Error).message}`,
    )
  }
}

/**
 * Lo que escribe un flujo en la carpeta de su proyecto (el export), y los archivos de la config que
 * ya no escribe: las definiciones que había en disco y el flujo sacó.
 */
export function flowExport(runner: FlowRunner | undefined, flow: FlowInput, catalog: FlowCatalog) {
  const { project, base } = runner ? baseOf(runner, flow) : {}
  const dir = project ? runner?.config.project(project)?.dir : undefined
  let definitions: Definitions
  try {
    definitions = flowDefinitions(flow, base, writesOf(catalog))
  } catch (error) {
    throw new HttpError(422, `No se puede escribir la config: ${(error as Error).message}`)
  }
  const raw = runner?.config.raw ?? (() => '')
  const paths = (of: Definitions) =>
    new Set([...of.agents, ...of.pipelines].map((located) => located.path))
  const kept = paths(definitions)
  return {
    project,
    dir,
    files: exportFiles(definitions, flow.board.manual, dir, raw, base),
    // Una definición inline vive en `runner.yaml` o `project.yaml`: ese archivo nunca sale.
    removed: base
      ? [...paths(base)].filter((path) => !kept.has(path) && !CONFIG_FILE.test(path))
      : [],
  }
}
