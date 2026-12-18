/**
 * El contrato de una action: una definición (o una lista) que el runner registra en su scope:
 *
 *   src/actions/builtin/                  las del runner: globales, las ve toda fuente
 *   <config>/actions/*.ts                 globales propias de un deploy (`sources.actions`)
 *   <config>/projects/<id>/actions/*.ts   del proyecto: sólo su fuente, y ganan sobre las globales
 *   actions/_lib/                         helpers: no se registran
 *
 * El runner no arma ninguna acción: le da a cada definición lo que monta —los servicios (GitHub,
 * workspace, …), el proyecto de la fuente que la pide y las `options` del YAML— y la definición
 * hace el resto.
 *
 * ```ts
 * import { defineAction } from '@ia-flow/runner-v2/actions'
 * export default defineAction({ id: 'resolve_task', create: (ctx) => new ResolveTaskAction(…) })
 * ```
 */
import type { Action } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import type { SlackClient, SlackUserDirectory } from '@ia-flow/slack-api'
import type { WorkspaceManager, WorkspaceSession } from '@ia-flow/workspace'
import type { AssistantDesk } from '../assistant/AssistantDesk.js'
import type { SlackProposals } from '../assistant/slack/SlackProposals.js'
import type { Boards } from '../board/Boards.js'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import type { SubagentDesk } from '../delegate/SubagentDesk.js'
import type { LocalClaims } from '../engine/LocalClaims.js'
import type { TaskDesk } from '../inbox/TaskDesk.js'
import type { UserCommentLedger } from '../intake/heldComments.js'
import type { SlackClickSecrets } from '../intake/slackClickSecrets.js'

export type { AssistantDesk } from '../assistant/AssistantDesk.js'
export type { AssistantSession } from '../assistant/AssistantSession.js'
export { ACTION_LABELS, asToolResult } from '../assistant/AssistantSession.js'
export { BOARD_PAGE_LIMIT, BOARD_PAGE_MAX_LIMIT } from '../assistant/boardView.js'
export {
  DEFAULT_TRACE_FIELDS,
  TRACE_FIELDS,
  TRACE_PAGE_LIMIT,
  TRACE_PAGE_MAX_LIMIT,
} from '../assistant/tracePage.js'
export {
  TRACE_SEARCH_LIMIT,
  TRACE_SEARCH_MAX_LIMIT,
  TRACE_SEARCH_SAMPLES,
} from '../assistant/traceSearch.js'
export type { ProjectConfig } from '../config/RunnerConfig.js'
export { SlackReviewSchema } from '../config/RunnerConfig.js'

/** Lo que el runner monta y comparte con todas las actions. */
export interface RunnerServices {
  /** GitHub con la identidad del runner; en la fuente de un ámbito de la App, la de SU
   *  instalación. */
  github: GithubClient
  /** GitHub con la identidad de una instalación de la App (sin instalación, `github`): para una
   *  action global que actúa sobre proyectos de varias instalaciones (el intake). Sin esto, todos
   *  con `github`. */
  githubFor?: (installationId?: number) => GithubClient
  /** El board de cada proyecto: donde se escribe la columna de una card y se agregan issues. */
  boards: Boards
  /** Los clones y worktrees de las tasks. */
  workspace: WorkspaceManager
  /** El worktree de CADA corrida, a demanda (`workspaceTargetFor`): lo comparten las tools de
   *  disco y los providers que corren en él (`claude-cli`). */
  session: WorkspaceSession
  /** La credencial de los `git` de red. En la fuente global, la de la instalación de `repo` (el
   *  de la task sobre la que trabaja el comando, o la de su cuenta); la del runner sólo sin repo o
   *  con uno de una cuenta de sus proyectos del YAML; de una cuenta ajena, ninguna. En la fuente
   *  de un ámbito, siempre la de su instalación (ignora `repo`). */
  gitCredential: (repo?: { owner: string; repo: string }) => Promise<string | undefined>
  /** Slack con el bot token (`SLACK_BOT_TOKEN`); sin token, `enabled` es false. */
  slack: SlackClient
  /** `slack.users` de `runner.yaml`: login de GitHub → usuario de Slack. */
  slackUsers: SlackUserDirectory
  /** Los pedidos abiertos al asistente de la web: las actions `assistant_*` encuentran el suyo. */
  assistant: AssistantDesk
  /** Los subagentes de un agente (`agents:`): arma sus tools y las corre. Se conecta al montar. */
  subagents: SubagentDesk
  /** Las propuestas del asistente publicadas en Slack con botones, y los clics que las deciden
   *  (`slack_confirm_proposal`). Se conecta a la bandeja al servir. */
  slackProposals: SlackProposals
  /** Los `response_url` de los clics recientes (no viajan en el `slack.action`). */
  slackClickSecrets: SlackClickSecrets
  /** Lo que el runner hace sobre una task fuera de GitHub (relanzar, re-ejecutar el review). */
  tasks: TaskDesk
  /** Los comentarios que el runner publicó a nombre de una persona (`post_user_comment`): el intake
   *  no los vuelve a publicar al destrabar la task. */
  userComments: UserCommentLedger
  /** Las tasks tomadas por una sesión local (`inbox.labels.local`): el intake suelta lo que el
   *  runner tenía vivo en ellas al llegar el label. */
  localClaims: LocalClaims
  log: (line: string) => void
}

/** Lo que recibe `create`: quién la pide y con qué. */
export interface ActionContext {
  /** La fuente que la pide: el id de un proyecto, o `runner` (la global). */
  sourceId: string
  /** El agente que la recibe como tool, si la pide un agente. */
  agentId?: string
  /** Las `options` de la entrada del YAML. */
  options: Record<string, unknown>
  /** El proyecto de la fuente que la pide; en la global, ninguno. */
  project?: ProjectConfig
  /** Todos los proyectos montados: para una action global que decide de cuál es un evento. */
  projects(): ProjectConfig[]
  services: RunnerServices
}

export interface ActionDefinition {
  kind: 'action'
  /** El nombre con el que el YAML la pide (`action: <id>`, `tools: [<id>]`). */
  id: string
  create(ctx: ActionContext): Action | Action[]
}

/** Un mapper de `onError` (`input`/`report` a partir del error), por nombre. */
export interface MapperDefinition {
  kind: 'mapper'
  id: string
  map(error: Error): unknown
}

export type Definition = ActionDefinition | MapperDefinition

export function defineAction(definition: Omit<ActionDefinition, 'kind'>): ActionDefinition {
  return { kind: 'action', ...definition }
}

export function defineMapper(definition: Omit<MapperDefinition, 'kind'>): MapperDefinition {
  return { kind: 'mapper', ...definition }
}
