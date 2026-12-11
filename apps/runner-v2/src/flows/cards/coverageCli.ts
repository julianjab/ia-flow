/**
 * `bun run flows:coverage <carpeta de un proyecto>`: lee `agents/*.yaml` y `pipelines/*.yaml` de
 * una config y dice cuánto entra como tarjetas. Sin el catálogo de acciones no sabe cuáles sólo
 * leen: toma como escritura lo que el agente tiene permitido escribir.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { parse } from 'yaml'
import { coverageReport } from './coverage.js'
import { readCards } from './readCards.js'

function docs<T>(dir: string): T[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.yaml'))
    .sort()
    .map((file) => parse(readFileSync(join(dir, file), 'utf8')) as T)
}

if (import.meta.main) {
  const project = process.argv[2]
  if (!project) {
    process.stderr.write('uso: bun run flows:coverage <carpeta del proyecto>\n')
    process.exit(1)
  }
  const agents = docs<AgentDoc>(join(project, 'agents'))
  const pipelines = docs<PipelineDoc>(join(project, 'pipelines'))
  const read = readCards(agents, pipelines, () => true)
  process.stdout.write(`${coverageReport(read, pipelines.length)}\n`)
}
