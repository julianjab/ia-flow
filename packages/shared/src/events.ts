/**
 * Los eventos de una task que una tarjeta puede escuchar y los campos que trae cada uno: lo que la
 * web ofrece para "cuándo corre" y para sus condiciones. Es el contrato, no una lista a mano: un
 * test del runner (`intake/eventCatalog.test.ts`) arma el payload real de cada evento y falla si
 * un campo de acá no viene o si viene uno que no está acá.
 *
 * Los valores de un campo (`values`) están sólo cuando el payload los fija (la `action` de un
 * evento, el estado de un review, la conclusión del CI). Lo que depende de la organización
 * (columnas, labels, repos, el tipo de tarea) sale de sus catálogos, no de acá.
 */

/** Lo que dispara una tarjeta, como lo ve una persona: uno o varios eventos del engine. */
export type CardTrigger =
  | 'arrive'
  | 'created'
  | 'card_edited'
  | 'comment'
  | 'ci'
  | 'pr_review'
  | 'pull_request'
  | 'labeled'
  | 'unlabeled'
  | 'unblocked'
  | 'answered'
  | 'blockers_refined'
  | 'related_merged'
  | 'pr_conflict'
  | 'base_merged'
  | 'child_status_changed'
  | 'child_labeled'

/** La opción del intake (`resolve_task` en `runner.yaml`) sin la cual el evento o el campo no
 *  existe: la web lo muestra apagado hasta que la señal se prende. */
export type EventSignal =
  | 'unblockDependents'
  | 'answerUnblocks'
  | 'notifyParent'
  | 'notifyParentOfStatus'
  | 'childPrdOn'
  | 'notifyParentOfLabels'
  | 'notifySiblingConflicts'
  | 'refinedStatuses'
  | 'notifyBlockersRefined'
  | 'notifyRelatedMerged'
  | 'stacking'

export interface EventField {
  /** Ruta punteada sobre el payload, como la escribe un `when` (`conclusion`, `pr.head.sha`). */
  path: string
  type: 'string' | 'number' | 'boolean' | 'list' | 'object'
  label: string
  values?: readonly string[]
  /** No viene siempre (un comentario en un PR trae `prNumber`; en un issue, no). */
  optional?: true
  /** Lo pone una pipeline al volver a publicar el evento (un `emit`), no el intake: el payload que
   *  arma el intake nunca lo trae. Va siempre con `optional`. */
  fromPipeline?: true
  signal?: EventSignal
}

export interface TaskEvent {
  /** El evento del engine (`on` de una pipeline). */
  type: string
  trigger: CardTrigger
  label: string
  signal?: EventSignal
  /** Los campos propios del evento; los de toda task están en `TASK_FIELDS`. */
  fields: readonly EventField[]
}

const ISSUE_EVENT_SENDER: EventField = {
  path: 'sender',
  type: 'string',
  label: 'Quién lo hizo',
  optional: true,
}

const PR_FIELDS: readonly EventField[] = [
  { path: 'pr.number', type: 'number', label: 'Número del PR' },
  { path: 'pr.title', type: 'string', label: 'Título del PR' },
  { path: 'pr.state', type: 'string', label: 'Estado del PR', values: ['open', 'closed'] },
  { path: 'pr.isDraft', type: 'boolean', label: 'El PR es borrador' },
  { path: 'pr.merged', type: 'boolean', label: 'El PR está mergeado' },
  { path: 'pr.author', type: 'string', label: 'Autor del PR' },
  { path: 'pr.head.ref', type: 'string', label: 'Rama del PR' },
  { path: 'pr.head.sha', type: 'string', label: 'Commit del PR' },
  { path: 'pr.base.ref', type: 'string', label: 'Rama base del PR' },
  { path: 'pr.url', type: 'string', label: 'Link del PR' },
  { path: 'prNumber', type: 'number', label: 'Número del PR' },
]

const PR_ACTIONS = [
  'opened',
  'reopened',
  'closed',
  'synchronize',
  'edited',
  'labeled',
  'unlabeled',
  'ready_for_review',
  'converted_to_draft',
  'review_requested',
] as const

const CI_CONCLUSIONS = [
  'success',
  'failure',
  'neutral',
  'cancelled',
  'skipped',
  'timed_out',
  'action_required',
  'stale',
  'startup_failure',
] as const

/** Lo que trae un aviso sobre el padre: el hijo que lo causó. */
const CHILD_FIELDS: readonly EventField[] = [
  { path: 'child', type: 'string', label: 'El hijo (owner/repo#n)' },
  { path: 'childUrl', type: 'string', label: 'Link del hijo' },
]

/** Lo que trae un comentario que llegó por Slack (`source: slack`): dónde contestar y los hechos
 *  con los que la config decide si lo toma (también en el `slack.message` crudo). */
const SLACK_COMMENT_FIELDS: readonly EventField[] = [
  { path: 'source', type: 'string', label: 'De dónde llegó', values: ['slack'], optional: true },
  { path: 'slack.channel', type: 'string', label: 'Canal de Slack', optional: true },
  { path: 'slack.threadTs', type: 'string', label: 'Hilo de Slack (ts)', optional: true },
  { path: 'slack.thread', type: 'string', label: 'Link del hilo de Slack', optional: true },
  { path: 'slack.ts', type: 'string', label: 'El mensaje de Slack (ts)', optional: true },
  {
    path: 'slack.isThreadReply',
    type: 'boolean',
    label: 'Es respuesta de un hilo',
    optional: true,
  },
  { path: 'slack.author', type: 'string', label: 'Autor (id de Slack)', optional: true },
  { path: 'slack.authorIsBot', type: 'boolean', label: 'Lo escribió un bot', optional: true },
  { path: 'slack.mentionsSelf', type: 'boolean', label: 'Menciona al runner', optional: true },
  { path: 'slack.root.fromBot', type: 'boolean', label: 'Un bot abrió el hilo', optional: true },
  {
    path: 'slack.root.fromSelf',
    type: 'boolean',
    label: 'El runner abrió el hilo',
    optional: true,
  },
  {
    path: 'slack.root.mentionsSelf',
    type: 'boolean',
    label: 'El mensaje que abrió el hilo menciona al runner',
    optional: true,
  },
  { path: 'slack.root.author', type: 'string', label: 'Quién abrió el hilo', optional: true },
  { path: 'replyInstructions', type: 'string', label: 'Cómo contestar en Slack', optional: true },
]

/**
 * Los hechos de un review para decidir con un `when`, sin un modelo: el review entero (`review.*`,
 * el body sin recortar) y los hilos del PR (`threads.*`), de la misma lectura que `task.comments`.
 * Un autor es bot por su tipo de cuenta en GitHub (una App, `__typename == Bot`), no por el
 * sufijo `[bot]`: un agente con cuenta de usuario cuenta como persona. Los hechos de los hilos
 * sólo vienen si el intake los leyó (con el PR abierto); un hilo desactualizado (outdated) sin
 * resolver cuenta como pendiente, como en `task.comments`.
 */
const REVIEW_FACTS: readonly EventField[] = [
  { path: 'review.id', type: 'number', label: 'Id del review' },
  {
    path: 'review.state',
    type: 'string',
    label: 'Veredicto',
    values: ['approved', 'changes_requested', 'commented', 'dismissed'],
  },
  { path: 'review.body', type: 'string', label: 'Texto del review, entero' },
  { path: 'review.author', type: 'string', label: 'Quién revisó' },
  {
    path: 'review.authorIsBot',
    type: 'boolean',
    label: 'Lo hizo una App (cuenta Bot de GitHub; un agente con cuenta de usuario no)',
  },
  { path: 'review.url', type: 'string', label: 'Link del review' },
  {
    path: 'review.threads.total',
    type: 'number',
    label:
      'Hilos que abrió el review (su primer comentario es del review; uno que sólo responde hilos existentes da 0)',
    optional: true,
  },
  {
    path: 'review.threads.unresolved',
    type: 'number',
    label: 'Hilos del review sin resolver',
    optional: true,
  },
  {
    path: 'review.threads.unresolvedHuman',
    type: 'number',
    label:
      'Hilos del review sin resolver abiertos por una persona (ni una App ni una cuenta borrada)',
    optional: true,
  },
  {
    path: 'threads.unresolved',
    type: 'number',
    label: 'Hilos del PR sin resolver',
    optional: true,
  },
  {
    path: 'threads.unresolvedHuman',
    type: 'number',
    label: 'Hilos del PR sin resolver abiertos por una persona (ni una App ni una cuenta borrada)',
    optional: true,
  },
  {
    path: 'threads.truncated',
    type: 'boolean',
    label: 'El PR tiene más hilos de los leídos (30): los conteos pueden quedar cortos',
    optional: true,
  },
  {
    path: 'threads.list',
    type: 'list',
    label:
      'Hilos del PR sin resolver, primero los del review y después por fecha (máx. 20; de cada uno id, path, line, author, authorIsBot, ofReview y el body de su primer comentario, hasta 1000 caracteres)',
    optional: true,
  },
]

export const TASK_EVENTS: readonly TaskEvent[] = [
  {
    type: 'issue.status_changed',
    trigger: 'arrive',
    label: 'Llega a la columna',
    fields: [
      { path: 'from', type: 'string', label: 'Columna de la que sale', optional: true },
      { path: 'to', type: 'string', label: 'Columna a la que llega' },
      ISSUE_EVENT_SENDER,
    ],
  },
  { type: 'issue.created', trigger: 'created', label: 'Se agrega al board', fields: [] },
  {
    type: 'issue.opened',
    trigger: 'created',
    label: 'Se abre el issue',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: ['opened'] },
      ISSUE_EVENT_SENDER,
    ],
  },
  {
    type: 'projects_v2_item.edited',
    trigger: 'card_edited',
    label: 'Cambia otro campo de la card',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: ['edited'] },
      { path: 'fieldName', type: 'string', label: 'Campo que cambió' },
    ],
  },
  {
    type: 'issue_comment',
    trigger: 'comment',
    label: 'Un comentario',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: ['created'] },
      { path: 'body', type: 'string', label: 'Texto del comentario' },
      { path: 'author', type: 'string', label: 'Autor del comentario' },
      { path: 'commentId', type: 'number', label: 'Id del comentario' },
      { path: 'pr.number', type: 'number', label: 'PR comentado', optional: true },
      { path: 'prNumber', type: 'number', label: 'PR comentado', optional: true },
      ...SLACK_COMMENT_FIELDS,
      // Un comentario que una pipeline ya miró y vuelve a publicar (un `emit` o una action con
      // `triaged: true`) para que lo atiendan otras: la marca evita que lo vuelva a tomar.
      {
        path: 'triaged',
        type: 'boolean',
        label: 'Ya lo triaron y se volvió a publicar',
        optional: true,
        fromPipeline: true,
      },
    ],
  },
  {
    type: 'check_suite',
    trigger: 'ci',
    label: 'Termina el CI (check suite)',
    fields: ciFields('check_suite'),
  },
  {
    type: 'workflow_run',
    trigger: 'ci',
    label: 'Termina el CI (workflow de Actions)',
    fields: ciFields('workflow_run'),
  },
  {
    type: 'pull_request',
    trigger: 'pull_request',
    label: 'Algo en el PR',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: PR_ACTIONS },
      ...PR_FIELDS,
      { path: 'label', type: 'string', label: 'Label puesto o sacado', optional: true },
    ],
  },
  {
    type: 'pull_request_review',
    trigger: 'pr_review',
    label: 'Un review del PR',
    fields: [
      {
        path: 'action',
        type: 'string',
        label: 'Acción',
        values: ['submitted', 'edited', 'dismissed'],
      },
      ...PR_FIELDS,
      {
        path: 'state',
        type: 'string',
        label: 'Veredicto',
        values: ['approved', 'changes_requested', 'commented', 'dismissed'],
      },
      { path: 'reviewer', type: 'string', label: 'Quién revisó' },
      { path: 'body', type: 'string', label: 'Texto del review' },
      ...REVIEW_FACTS,
    ],
  },
  {
    type: 'issue.labeled',
    trigger: 'labeled',
    label: 'Recibe un label',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: ['labeled'] },
      { path: 'label', type: 'string', label: 'Label puesto' },
      ISSUE_EVENT_SENDER,
    ],
  },
  {
    type: 'issue.unlabeled',
    trigger: 'unlabeled',
    label: 'Le sacan un label',
    fields: [
      { path: 'action', type: 'string', label: 'Acción', values: ['unlabeled'] },
      { path: 'label', type: 'string', label: 'Label sacado' },
      ISSUE_EVENT_SENDER,
    ],
  },
  {
    type: 'issue.unblocked',
    trigger: 'unblocked',
    label: 'Se mergea su último prerrequisito',
    signal: 'unblockDependents',
    fields: [],
  },
  {
    type: 'issue.answered',
    trigger: 'answered',
    label: 'Una persona con write contesta en una card trabada',
    signal: 'answerUnblocks',
    fields: [
      { path: 'action', type: 'string', label: 'Acción del comentario', values: ['created'] },
      { path: 'body', type: 'string', label: 'Texto de la respuesta' },
      { path: 'author', type: 'string', label: 'Quién contestó' },
      { path: 'commentId', type: 'number', label: 'Id del comentario' },
      { path: 'label', type: 'string', label: 'El label que la trababa' },
    ],
  },
  {
    type: 'issue.base_merged',
    trigger: 'base_merged',
    label: 'Se mergea el PR sobre el que está apilado',
    signal: 'stacking',
    fields: [
      { path: 'from', type: 'string', label: 'Rama que se mergeó' },
      { path: 'to', type: 'string', label: 'Rama en la que entró' },
      { path: 'mergedPr', type: 'string', label: 'PR mergeado (owner/repo#n)' },
      { path: 'pr.number', type: 'number', label: 'Su PR' },
      { path: 'prNumber', type: 'number', label: 'Su PR' },
    ],
  },
  {
    type: 'issue.blockers_refined',
    trigger: 'blockers_refined',
    label: 'Sus prerrequisitos quedan refinados',
    signal: 'notifyBlockersRefined',
    fields: [
      { path: 'blocker', type: 'string', label: 'El último prerrequisito (owner/repo#n)' },
      { path: 'to', type: 'string', label: 'Columna a la que llegó' },
    ],
  },
  {
    type: 'issue.related_merged',
    trigger: 'related_merged',
    label: 'Se mergea un PR que toca su zona de impacto',
    signal: 'notifyRelatedMerged',
    fields: [
      { path: 'mergedPr', type: 'string', label: 'PR mergeado (owner/repo#n)' },
      { path: 'files', type: 'list', label: 'Archivos en común' },
    ],
  },
  {
    type: 'issue.pr_conflict',
    trigger: 'pr_conflict',
    label: 'Su PR queda en conflicto',
    signal: 'notifySiblingConflicts',
    fields: [
      { path: 'mergedPr', type: 'string', label: 'PR mergeado (owner/repo#n)' },
      { path: 'mergedChild', type: 'string', label: 'Hermano que se mergeó', optional: true },
      { path: 'epic', type: 'string', label: 'Épica', optional: true },
      { path: 'pr.number', type: 'number', label: 'Su PR' },
      { path: 'prNumber', type: 'number', label: 'Su PR' },
    ],
  },
  {
    type: 'issue.child_status_changed',
    trigger: 'child_status_changed',
    label: 'Un hijo cambia de columna',
    signal: 'notifyParentOfStatus',
    fields: [
      { path: 'from', type: 'string', label: 'Columna de la que sale el hijo', optional: true },
      { path: 'to', type: 'string', label: 'Columna a la que llega el hijo' },
      ISSUE_EVENT_SENDER,
      ...CHILD_FIELDS,
      {
        path: 'childTitle',
        type: 'string',
        label: 'Título del hijo',
        optional: true,
        signal: 'childPrdOn',
      },
      {
        path: 'childPrd',
        type: 'string',
        label: 'PRD del hijo',
        optional: true,
        signal: 'childPrdOn',
      },
    ],
  },
  {
    type: 'issue.child_labeled',
    trigger: 'child_labeled',
    label: 'Un hijo recibe un label',
    signal: 'notifyParentOfLabels',
    fields: [{ path: 'label', type: 'string', label: 'Label puesto' }, ...CHILD_FIELDS],
  },
]

function ciFields(kind: 'check_suite' | 'workflow_run'): EventField[] {
  return [
    { path: 'action', type: 'string', label: 'Acción', values: ['completed'] },
    { path: 'conclusion', type: 'string', label: 'Resultado', values: CI_CONCLUSIONS },
    { path: 'status', type: 'string', label: 'Estado', values: ['completed'] },
    { path: 'name', type: 'string', label: 'Nombre del check o workflow' },
    { path: 'branch', type: 'string', label: 'Rama' },
    { path: 'sha', type: 'string', label: 'Commit' },
    { path: 'url', type: 'string', label: 'Link de la corrida' },
    { path: 'prNumber', type: 'number', label: 'Número del PR' },
    { path: 'pr.number', type: 'number', label: 'Número del PR' },
    { path: 'kind', type: 'string', label: 'Tipo de corrida', values: [kind] },
  ]
}

/** El PR abierto de la task en `pr.*`: los de `PR_FIELDS` que no son del webhook (`isDraft`,
 *  `merged`, `prNumber`, `label`). */
const OPEN_PR_FIELDS = PR_FIELDS.filter((field) =>
  [
    'pr.number',
    'pr.title',
    'pr.state',
    'pr.author',
    'pr.head.ref',
    'pr.head.sha',
    'pr.base.ref',
    'pr.url',
  ].includes(field.path),
)

/** Lo que trae todo evento de una task, venga de donde venga. */
export const TASK_FIELDS: readonly EventField[] = [
  { path: 'eventType', type: 'string', label: 'Qué evento es' },
  { path: 'owner', type: 'string', label: 'Dueño del repo' },
  { path: 'repo', type: 'string', label: 'Repo de la task' },
  { path: 'number', type: 'number', label: 'Número del issue' },
  { path: 'issueNumber', type: 'number', label: 'Número del issue' },
  { path: 'repos', type: 'list', label: 'Repos de la task' },
  { path: 'task_type', type: 'string', label: 'Tipo de tarea' },
  { path: 'item.status', type: 'string', label: 'Columna de la card' },
  { path: 'item.type', type: 'string', label: 'Tipo de tarea' },
  { path: 'item.repos', type: 'list', label: 'Repos de la task' },
  { path: 'item.labels', type: 'list', label: 'Labels' },
  { path: 'item.blocked', type: 'boolean', label: 'Tiene prerrequisitos abiertos' },
  { path: 'item.kind', type: 'string', label: 'Es un issue o sólo un PR', values: ['issue', 'pr'] },
  {
    path: 'item.blockersRefined',
    type: 'boolean',
    label: 'Sus prerrequisitos ya tienen PRD',
    optional: true,
    signal: 'refinedStatuses',
  },
  { path: 'project.repos', type: 'string', label: 'Catálogo de repos (texto)' },
  // Un evento sin PR propio (la card que llega a Review) ve el PR abierto de la task con la forma
  // de un evento de PR.
  ...OPEN_PR_FIELDS.map((field) => ({ ...field, optional: true as const })),
  { path: 'task.id', type: 'string', label: 'La task (owner/repo#n)' },
  { path: 'task.title', type: 'string', label: 'Título' },
  { path: 'task.description', type: 'string', label: 'Descripción (PRD)' },
  { path: 'task.issueUrl', type: 'string', label: 'Link del issue' },
  { path: 'task.repos', type: 'string', label: 'Repo de la task' },
  { path: 'task.repo.name', type: 'string', label: 'Repo de la task' },
  { path: 'task.branch', type: 'string', label: 'Rama de la task' },
  { path: 'task.repo_prompts', type: 'string', label: 'Notas del repo' },
  { path: 'task.comments', type: 'string', label: 'Comentarios (timeline)' },
  {
    path: 'task.ci',
    type: 'string',
    label: 'CI del PR abierto',
    values: ['', 'pending', 'success', 'failure', 'cancelled'],
  },
  { path: 'task.blockers', type: 'string', label: 'Prerrequisitos abiertos (texto)' },
  { path: 'task.pr', type: 'object', label: 'PR abierto de la task', optional: true },
  {
    path: 'task.stack',
    type: 'object',
    label: 'Rama sobre la que se apila',
    optional: true,
    signal: 'stacking',
  },
  {
    path: 'task.owner',
    type: 'string',
    label: 'Owner del issue: el primer assignee humano o, si no hay, su autor humano',
    optional: true,
  },
  { path: 'task.lastRunAt', type: 'string', label: 'Última corrida', optional: true },
  { path: 'task.news', type: 'string', label: 'Novedades desde la última corrida', optional: true },
]

/** El evento del engine → su disparador de tarjeta. */
export const TRIGGER_OF: Readonly<Record<string, CardTrigger>> = Object.fromEntries(
  TASK_EVENTS.map((event) => [event.type, event.trigger]),
)
