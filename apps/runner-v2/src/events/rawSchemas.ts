/**
 * Los campos principales de los crudos de GitHub más comunes, declarados: el lienzo los ofrece
 * aunque todavía no haya llegado ninguna muestra. Lo inferido de las muestras se suma
 * (`eventTypes.ts`). Las rutas son las del webhook de GitHub tal cual, más `actor` (lo agrega el
 * runner, `intake/actor.ts`).
 */
import type { SchemaField } from '@ia-flow/shared'

const COMMON: readonly SchemaField[] = [
  { path: 'action', type: 'string', label: 'Qué pasó' },
  { path: 'actor', type: 'string', label: 'Quién lo causó (login)' },
  { path: 'sender.login', type: 'string', label: 'Quién lo mandó (login)' },
  { path: 'sender.type', type: 'string', label: 'Tipo de quien lo mandó', values: ['Bot', 'User'] },
  { path: 'repository.full_name', type: 'string', label: 'Repo (owner/nombre)' },
  { path: 'repository.name', type: 'string', label: 'Nombre del repo' },
  { path: 'repository.owner.login', type: 'string', label: 'Dueño del repo' },
  { path: 'repository.private', type: 'boolean', label: 'El repo es privado' },
]

const ISSUE: readonly SchemaField[] = [
  { path: 'issue.number', type: 'number', label: 'Número del issue' },
  { path: 'issue.title', type: 'string', label: 'Título del issue' },
  { path: 'issue.body', type: 'string', label: 'Cuerpo del issue', optional: true },
  { path: 'issue.state', type: 'string', label: 'Estado del issue', values: ['open', 'closed'] },
  { path: 'issue.labels', type: 'list', label: 'Labels del issue' },
  { path: 'issue.user.login', type: 'string', label: 'Autor del issue' },
  { path: 'issue.html_url', type: 'string', label: 'Link del issue' },
  { path: 'issue.pull_request', type: 'object', label: 'Es un PR', optional: true },
]

const PULL_REQUEST: readonly SchemaField[] = [
  { path: 'pull_request.number', type: 'number', label: 'Número del PR' },
  { path: 'pull_request.title', type: 'string', label: 'Título del PR' },
  { path: 'pull_request.body', type: 'string', label: 'Cuerpo del PR', optional: true },
  {
    path: 'pull_request.state',
    type: 'string',
    label: 'Estado del PR',
    values: ['open', 'closed'],
  },
  { path: 'pull_request.draft', type: 'boolean', label: 'El PR es borrador' },
  { path: 'pull_request.merged', type: 'boolean', label: 'El PR está mergeado' },
  { path: 'pull_request.user.login', type: 'string', label: 'Autor del PR' },
  { path: 'pull_request.head.ref', type: 'string', label: 'Rama del PR' },
  { path: 'pull_request.base.ref', type: 'string', label: 'Rama base del PR' },
  { path: 'pull_request.labels', type: 'list', label: 'Labels del PR' },
  { path: 'pull_request.html_url', type: 'string', label: 'Link del PR' },
]

const withAction = (values: string[]): SchemaField => ({
  path: 'action',
  type: 'string',
  label: 'Qué pasó',
  values,
})

/** Las rutas de `extra` pisan las de `COMMON` con la misma ruta (la `action` con sus valores). */
function fields(...groups: (readonly SchemaField[])[]): SchemaField[] {
  const byPath = new Map<string, SchemaField>()
  for (const field of [COMMON, ...groups].flat()) byPath.set(field.path, field)
  return [...byPath.values()]
}

export const RAW_SCHEMAS: Readonly<Record<string, SchemaField[]>> = {
  'github.issue_comment': fields(ISSUE, [
    withAction(['created', 'edited', 'deleted']),
    { path: 'comment.id', type: 'number', label: 'Id del comentario' },
    { path: 'comment.body', type: 'string', label: 'Texto del comentario' },
    { path: 'comment.user.login', type: 'string', label: 'Autor del comentario' },
    { path: 'comment.html_url', type: 'string', label: 'Link del comentario' },
  ]),
  'github.issues': fields(ISSUE, [
    withAction(['opened', 'edited', 'closed', 'reopened', 'labeled', 'unlabeled', 'assigned']),
    { path: 'label.name', type: 'string', label: 'Label puesto o sacado', optional: true },
  ]),
  'github.pull_request': fields(PULL_REQUEST, [
    withAction([
      'opened',
      'edited',
      'closed',
      'reopened',
      'synchronize',
      'labeled',
      'ready_for_review',
    ]),
    { path: 'label.name', type: 'string', label: 'Label puesto o sacado', optional: true },
  ]),
  'github.pull_request_review': fields(PULL_REQUEST, [
    withAction(['submitted', 'edited', 'dismissed']),
    {
      path: 'review.state',
      type: 'string',
      label: 'Veredicto',
      values: ['approved', 'changes_requested', 'commented'],
    },
    { path: 'review.body', type: 'string', label: 'Texto del review', optional: true },
    { path: 'review.user.login', type: 'string', label: 'Quién revisó' },
  ]),
  'github.workflow_run': fields([
    withAction(['requested', 'in_progress', 'completed']),
    { path: 'workflow_run.name', type: 'string', label: 'Workflow' },
    {
      path: 'workflow_run.conclusion',
      type: 'string',
      label: 'Conclusión',
      values: ['success', 'failure', 'cancelled', 'skipped', 'timed_out'],
      optional: true,
    },
    { path: 'workflow_run.head_branch', type: 'string', label: 'Rama' },
    { path: 'workflow_run.html_url', type: 'string', label: 'Link de la corrida' },
  ]),
}
