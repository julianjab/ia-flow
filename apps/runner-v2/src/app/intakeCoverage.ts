/**
 * Lo que el intake de la App tiene que escuchar (T199). El intake es config —una pipeline de la
 * fuente global con un paso `resolve_task` y su `on:`—: si a ese `on:` le falta un tipo, sus
 * webhooks nunca llegan a un ámbito y nada lo dice. Al arrancar con `app:`, el runner compara lo
 * que escucha con lo que los ámbitos necesitan y avisa (no falla).
 */
import type { Pipeline } from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import type { RunnerConfig } from '../config/RunnerConfig.js'

const log = createLogger('ia-flow-runner-v2.app')

/** El id de la action del intake (`actions/builtin/resolve_task.ts`). */
export const INTAKE_ACTION = 'resolve_task'

/**
 * Los webhooks crudos que la App necesita: los que `locate` (`@ia-flow/github-webhook`) traduce a
 * un evento de task —columnas de un board por labels (`issues`), comentarios, PRs, reviews y CI—
 * y `projects_v2_item`, las columnas de un ámbito `project`. Éste se exige siempre con `app:`: un
 * ámbito `project` se prende en caliente desde la web, sin reiniciar ni volver a revisar el intake.
 */
export const APP_INTAKE_TYPES = [
  'github.issues',
  'github.issue_comment',
  'github.pull_request',
  'github.pull_request_review',
  'github.check_suite',
  'github.workflow_run',
  'github.projects_v2_item',
] as const

/** Lo que importa de una pipeline: qué escucha y qué actions corren sus pasos. */
export interface IntakeCandidate {
  on: readonly string[]
  actions: readonly string[]
}

/**
 * Los tipos de `needed` que ninguna pipeline del intake (las que corren `resolve_task`) escucha,
 * en el orden de `needed`. El engine compara tipos exactos (`on.includes`): no hay comodines.
 */
export function missingIntakeTypes(
  pipelines: readonly IntakeCandidate[],
  needed: readonly string[] = APP_INTAKE_TYPES,
): string[] {
  const heard = new Set(
    pipelines
      .filter((pipeline) => pipeline.actions.includes(INTAKE_ACTION))
      .flatMap((pipeline) => pipeline.on),
  )
  return needed.filter((type) => !heard.has(type))
}

/** El aviso de `missing`, o nada si no falta ninguno. */
export function intakeWarning(missing: readonly string[]): string | undefined {
  if (missing.length === 0) return undefined
  return (
    `la App (app: en runner.yaml) no recibe ${missing.join(', ')}: ninguna pipeline con ` +
    `"${INTAKE_ACTION}" en sources.pipelines lo escucha. Agregá a su on: ${missing.join(', ')} ` +
    '(ver "La App" en apps/runner-v2/README.md)'
  )
}

/** Lo que el aviso necesita de una pipeline construida. */
export function intakeCandidate(pipeline: Pick<Pipeline, 'on' | 'do'>): IntakeCandidate {
  // Un paso `action:` lleva el id de su action (también con `with` fijo); uno con `id:` propio, ése.
  return { on: pipeline.on, actions: pipeline.do.flatMap((step) => (step.id ? [step.id] : [])) }
}

/** Con `app:`, revisa el intake de la fuente global: loguea y devuelve el aviso (vacío si está
 *  completo). Sin `app:`, no lee nada. */
export function checkAppIntake(
  cfg: Pick<RunnerConfig, 'app'>,
  pipelines: () => readonly Pick<Pipeline, 'on' | 'do'>[],
): string[] {
  if (!cfg.app) return []
  const warning = intakeWarning(missingIntakeTypes(pipelines().map(intakeCandidate)))
  if (!warning) return []
  log.warn(warning)
  return [warning]
}
