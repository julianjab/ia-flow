/**
 * Las definiciones de un flujo → los archivos de la carpeta de su proyecto, con su ruta relativa a
 * ella. Lo compilado se escribe en YAML (en el archivo de donde se leyó, si se leyó de uno); lo que
 * quedó a mano se copia tal cual está en disco, byte a byte. Puro: leer el archivo entra como
 * parámetro.
 */
import { isAbsolute, relative } from 'node:path'
import type { FlowFile, ManualPiece } from '@ia-flow/shared'
import { stringify } from 'yaml'
import { idsOf } from './flowDefinitions.js'
import type { Definitions } from './loadDefinitions.js'

export function exportFiles(
  definitions: Definitions,
  manual: ManualPiece[],
  dir: string | undefined,
  raw: (path: string) => string,
): FlowFile[] {
  const byHand = { agent: idsOf(manual, 'agent'), pipeline: idsOf(manual, 'pipeline') }
  const file =
    (kind: ManualPiece['kind']) =>
    ({ path, doc }: { path: string; doc: { id: string } }): FlowFile => ({
      path: isAbsolute(path) && dir ? relative(dir, path) : path,
      content: byHand[kind].has(doc.id) ? raw(path) : stringify(doc),
    })
  return [...definitions.agents.map(file('agent')), ...definitions.pipelines.map(file('pipeline'))]
}
