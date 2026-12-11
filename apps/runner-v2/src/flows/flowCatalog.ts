/**
 * Con qué se arma un flujo: las plantillas, los agentes, los modelos y las acciones (fijos) más
 * lo que este runner ve (sus repos, los Projects que ya lee, sus providers y las señales que
 * prende su intake). Puro: lo del runner entra como parámetro.
 */
import type {
  EventSignal,
  FlowAction,
  FlowCatalog,
  FlowColumn,
  FlowIssueBoard,
  FlowModel,
  FlowProject,
  FlowPublishTarget,
  FlowTemplate,
} from '@ia-flow/shared'
import { FLOW_AGENTS } from './flowSeeds.js'

export { FLOW_AGENTS } from './flowSeeds.js'

/** Las columnas de la fuente `issue_status`: las de un board `kind: issues` con estas
 *  `statuses`. Sus ids son los nombres que ese board pone en `item.status` (y que `update_issue`
 *  escribe como label `status:`). */
export const ISSUE_STATUSES = ['Backlog', 'Todo', 'In progress', 'In review', 'Done']

export const FLOW_MODELS: FlowModel[] = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', note: 'Rápido. Para cambios chicos.' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'Equilibrado. La mayoría de tareas.' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'El más capaz. Cambios grandes.' },
]

/** Las acciones de GitHub que un agente puede usar como tool. `writes` es su `sideEffects`: las
 *  que no declaran `none` escriben. */
export const FLOW_ACTIONS: FlowAction[] = [
  { id: 'post_comment', name: 'Comentar en el issue', writes: true },
  { id: 'update_issue', name: 'Mover, etiquetar o cerrar el issue', writes: true },
  { id: 'update_issue_body', name: 'Editar la descripción', writes: true },
  { id: 'create_github_issue', name: 'Crear un issue', writes: true },
  { id: 'add_sub_issue', name: 'Sumar un sub-issue', writes: true },
  { id: 'mark_blocked_by', name: 'Marcar un prerrequisito', writes: true },
  { id: 'remove_blocked_by', name: 'Quitar un prerrequisito', writes: true },
  { id: 'react_to_comment', name: 'Reaccionar a un comentario', writes: true },
  { id: 'review_pull_request', name: 'Dejar un review en el PR', writes: true },
  { id: 'reply_pr_review_thread', name: 'Responder un hilo del review', writes: true },
  { id: 'resolve_pr_review_thread', name: 'Resolver un hilo del review', writes: true },
  { id: 'ensure_pull_request', name: 'Abrir o completar el PR', writes: true },
  { id: 'pr_checks', name: 'Ver el CI del PR', writes: false },
  { id: 'check_pr_mergeable', name: 'Ver si el PR se puede mergear', writes: false },
  { id: 'list_sub_issues_brief', name: 'Ver los sub-issues', writes: false },
  { id: 'view_image', name: 'Ver una imagen del issue', writes: false },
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
  /** Los boards `kind: issues` de su config. */
  issueBoards?: FlowIssueBoard[]
  providers?: string[]
  signals?: EventSignal[]
  /** Los proyectos de su config: los que se importan y exportan como flujo. */
  configProjects?: string[]
  /** A dónde se proponen los cambios por defecto: la config de git que lee el runner. */
  publishTarget?: FlowPublishTarget
}): FlowCatalog {
  return {
    templates: FLOW_TEMPLATES,
    agents: FLOW_AGENTS,
    models: FLOW_MODELS,
    actions: FLOW_ACTIONS,
    providers: runner.providers ?? [],
    signals: runner.signals ?? [],
    issue_status_columns: projectColumns(ISSUE_STATUSES),
    issue_boards: runner.issueBoards ?? [],
    projects: runner.projects,
    repos: [...new Set(runner.repos)].sort(),
    ...(runner.configProjects ? { config_projects: runner.configProjects } : {}),
    ...(runner.publishTarget ? { publish_target: runner.publishTarget } : {}),
  }
}
