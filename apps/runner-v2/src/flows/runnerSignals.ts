import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import type { EventSignal } from '@ia-flow/shared'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import { intakeSignals } from './signals.js'

/**
 * Las señales que prende la config de este runner: las de sus intakes (`resolve_task` en las
 * pipelines de `runner.yaml` y de cada proyecto) y el `stacking` de un proyecto. Una config que no
 * se lee no prende nada: el catálogo no se cae por eso.
 */
export function runnerSignals(cfg: Pick<RunnerConfig, 'source' | 'projects'>): EventSignal[] {
  const sources = [cfg.source, ...cfg.projects.map((project) => project.source)]
  const pipelines = sources.flatMap((source) => {
    try {
      return new YamlDefinitionSource(source).read().pipelines.map((located) => located.doc)
    } catch {
      return []
    }
  })
  return intakeSignals(
    pipelines,
    cfg.projects.some((project) => project.stacking !== undefined),
  )
}
