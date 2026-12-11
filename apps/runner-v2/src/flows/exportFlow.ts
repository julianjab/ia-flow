/**
 * Las definiciones de un flujo → los archivos de la carpeta de su proyecto. Lo compilado se
 * escribe en YAML; lo que quedó a mano se copia tal cual está en disco (byte a byte), con su ruta
 * relativa a la carpeta. Puro: leer el archivo entra como parámetro.
 */
import { isAbsolute, relative } from 'node:path'
import type { FlowFile } from '@ia-flow/shared'
import { stringify } from 'yaml'
import type { Definitions } from './loadDefinitions.js'

export function exportFiles(
  definitions: Definitions,
  dir: string | undefined,
  raw: (path: string) => string,
): FlowFile[] {
  const file = ({ path, doc }: { path: string; doc: unknown }): FlowFile =>
    isAbsolute(path) && dir
      ? { path: relative(dir, path), content: raw(path) }
      : { path, content: stringify(doc) }
  return [...definitions.agents, ...definitions.pipelines].map(file)
}
