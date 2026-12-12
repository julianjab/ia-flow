/**
 * `bun run flows:export <url del runner> <id del flujo> <carpeta del proyecto>`: pide el export de
 * un flujo (`GET /api/flows/:id/export`, con `IA_FLOW_API_TOKEN`) y lo escribe en la carpeta. Los
 * `*.yaml` de `agents/` y `pipelines/` que ya estaban se reemplazan: lo que el flujo no trae deja
 * de existir. `project.yaml` y `runner.yaml` no se tocan.
 */
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { FlowExportSchema, type FlowFile } from '@ia-flow/shared'

const FOLDERS = ['agents', 'pipelines']

/** Escribe los archivos en `dir`, después de sacar los YAML de sus carpetas. Uno que sale de la
 *  carpeta (`../`) no se escribe: es de otra parte de la config y no cambió. */
export function writeExport(dir: string, files: FlowFile[]): string[] {
  for (const folder of FOLDERS) {
    const at = join(dir, folder)
    if (!existsSync(at)) continue
    for (const file of readdirSync(at)) if (file.endsWith('.yaml')) unlinkSync(join(at, file))
  }
  const written: string[] = []
  for (const file of files) {
    const path = normalize(file.path)
    if (path.startsWith('..')) continue
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), file.content)
    written.push(path)
  }
  return written
}

if (import.meta.main) {
  const [url, id, dir] = process.argv.slice(2)
  if (!url || !id || !dir) {
    process.stderr.write('uso: bun run flows:export <url del runner> <id del flujo> <carpeta>\n')
    process.exit(1)
  }
  const res = await fetch(`${url.replace(/\/$/, '')}/api/flows/${id}/export`, {
    headers: { 'x-ia-flow-token': process.env.IA_FLOW_API_TOKEN ?? '' },
  })
  if (!res.ok) {
    process.stderr.write(`${res.status}: ${await res.text()}\n`)
    process.exit(1)
  }
  const written = writeExport(dir, FlowExportSchema.parse(await res.json()).files)
  process.stdout.write(`${written.length} archivos en ${dir}\n`)
}
