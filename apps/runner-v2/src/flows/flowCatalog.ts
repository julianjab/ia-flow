/**
 * Con qué se arma un flujo: las plantillas, los agentes y los modelos (fijos) más lo que este
 * runner ve (sus repos y los Projects que ya lee, con sus columnas). Puro: lo del runner entra
 * como parámetro.
 */
import type {
  FlowCatalog,
  FlowCatalogAgent,
  FlowColumn,
  FlowModel,
  FlowProject,
  FlowTemplate,
} from '@ia-flow/shared'

/** Las columnas del Status nativo de un issue de GitHub. Not planned y Duplicate cierran el issue:
 *  no son columnas de trabajo. */
export const ISSUE_STATUS_COLUMNS: FlowColumn[] = [
  { id: 'backlog', name: 'Backlog', runs_agents: false },
  { id: 'todo', name: 'Todo', runs_agents: true },
  { id: 'in_progress', name: 'In progress', runs_agents: true },
  { id: 'in_review', name: 'In review', runs_agents: true },
  { id: 'done', name: 'Done', runs_agents: false },
]

export const FLOW_MODELS: FlowModel[] = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', note: 'Rápido. Para cambios chicos.' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'Equilibrado. La mayoría de tareas.' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'El más capaz. Cambios grandes.' },
]

export const FLOW_AGENTS: FlowCatalogAgent[] = [
  {
    id: 'refiner',
    name: 'Refiner',
    does: 'Escribe el plan técnico en el issue',
    default_model: 'claude-sonnet-5-5',
    default_prompt:
      'Leé el issue y el código del repo.\nEscribí un plan accionable: archivos a tocar, criterios de aceptación y riesgos.',
    default_budget_usd: 2,
    default_condition: { op: 'always' },
    default_column: { issue_status: 'todo', project: 'Refine' },
  },
  {
    id: 'designer',
    name: 'Designer',
    does: 'Propone la pantalla antes del código',
    default_model: 'claude-opus-5-5',
    default_prompt:
      'Proponé la interfaz que pide el issue con los componentes del repo.\nDejá capturas y decisiones en un comentario.',
    default_budget_usd: 4,
    default_condition: { op: 'has_label', label: 'needs-design' },
    default_column: { issue_status: 'todo', project: 'Refined' },
  },
  {
    id: 'implementer',
    name: 'Implementer',
    does: 'Escribe el código y abre el PR',
    default_model: 'claude-opus-5-5',
    default_prompt:
      'Implementá el plan del issue en una rama nueva.\nCorré lint y tests antes de abrir el PR.',
    default_budget_usd: 5,
    default_condition: { op: 'lacks_label', label: 'blocked' },
    default_column: { issue_status: 'in_progress', project: 'Build' },
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    does: 'Revisa el PR contra el plan',
    default_model: 'claude-sonnet-5-5',
    default_prompt:
      'Revisá que el PR cumpla el plan y los criterios.\nComentá sólo lo que bloquea o es un bug.',
    default_budget_usd: 2,
    default_condition: { op: 'always' },
    default_column: { issue_status: 'in_review', project: 'Review' },
  },
  {
    id: 'e2e',
    name: 'E2E',
    does: 'Prueba el cambio en un navegador',
    default_model: 'claude-sonnet-5-5',
    default_prompt:
      'Levantá la app del PR y probá lo que promete.\nAdjuntá capturas y un veredicto.',
    default_budget_usd: 3,
    default_condition: { op: 'has_label', label: 'e2e-test' },
    default_column: { issue_status: 'in_review', project: 'Review' },
  },
]

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: 'basic',
    name: 'Básico',
    description: 'Refina, implementa y revisa',
    agents: ['refiner', 'implementer', 'reviewer'],
  },
  {
    id: 'design',
    name: 'Con diseño y e2e',
    description: 'Suma designer y pruebas en navegador',
    agents: ['refiner', 'designer', 'implementer', 'reviewer', 'e2e'],
  },
  {
    id: 'review',
    name: 'Solo revisión',
    description: 'Un reviewer en cada PR',
    agents: ['reviewer'],
  },
]

const IDLE_COLUMN = /^(backlog|done|closed|blocked)$/i

/** Las columnas de un Project tal como las da su board: Backlog, Done y Blocked no corren agentes. */
export function projectColumns(statuses: string[]): FlowColumn[] {
  return statuses.map((name) => ({ id: name, name, runs_agents: !IDLE_COLUMN.test(name) }))
}

export function buildFlowCatalog(runner: {
  repos: string[]
  projects: FlowProject[]
}): FlowCatalog {
  return {
    templates: FLOW_TEMPLATES,
    agents: FLOW_AGENTS,
    models: FLOW_MODELS,
    issue_status_columns: ISSUE_STATUS_COLUMNS,
    projects: runner.projects,
    repos: [...new Set(runner.repos)].sort(),
  }
}
