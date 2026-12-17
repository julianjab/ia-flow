/**
 * El contexto de una task que los prompts leen además del issue: `{{task.comments}}` (el timeline
 * del issue y de su PR) y `{{task.ci}}`. Cada review thread sin resolver lleva su `thread <id>` en
 * la cabecera, que es lo que `reply_pr_review_thread`/`resolve_pr_review_thread` necesitan.
 *
 * Puro: las respuestas de GitHub las lee el intake (`.config/.../intake/resolve-task.yaml`).
 */

interface Comment {
  createdAt: string
  origin: string
  author?: string
  body: string
}

type User = { login?: string; type?: string } | null | undefined

/** Un comentario del issue o del PR, como lo devuelve `GET /issues/{n}/comments`. */
export type RawComment = {
  id?: number
  body?: string | null
  created_at: string
  user?: User
}

/** Una review, como la devuelve `GET /pulls/{n}/reviews`. */
export type RawReview = { body?: string | null; submitted_at?: string; user?: User; state: string }

/** Un review thread, como lo devuelve `pullRequest.reviewThreads.nodes` por GraphQL. */
export interface RawThread {
  id: string
  isResolved: boolean
  path?: string | null
  line?: number | null
  comments?: {
    nodes?: Array<{
      body?: string | null
      createdAt: string
      /** `type` es el `__typename` del autor (`Bot`, `User`): el tipo de cuenta, como en REST. */
      author?: User
      /** El review con el que se publicó el comentario (el primero del hilo lo abrió). */
      pullRequestReview?: { databaseId?: number | null } | null
    }>
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Mismo formato que `formatComments` de ia-flow: el origen distingue "cambió el alcance"
 *  (issue) de "hay un problema con este código" (PR), y una review lleva `path:línea`. */
export function formatComments(comments: Comment[]): string {
  return [...comments]
    .filter((c) => c.body.trim())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => {
      const author = c.author ? ` · ${c.author}` : ''
      return `[${formatDate(c.createdAt)} · ${c.origin}${author}]\n${c.body.trim()}`
    })
    .join('\n\n')
}

/** Una corrida por check: el commit conserva las corridas reemplazadas de un mismo check (un
 *  workflow re-disparado, o el duplicado que `concurrency` cancela) en otra check suite y con el
 *  mismo nombre. Vale la última —la de `id` mayor—, como en la vista de checks de GitHub; un
 *  `cancelled` reemplazado por un `success` no es un rojo. Las corridas sin nombre o sin `id`
 *  quedan todas. */
export function latestCheckRuns<T extends { id?: number; name?: string }>(runs: T[]): T[] {
  const latest = new Map<string, T>()
  for (const run of runs) {
    if (run.name === undefined || run.id === undefined) continue
    const seen = latest.get(run.name)
    if (!seen || (seen.id ?? 0) < run.id) latest.set(run.name, run)
  }
  return runs.filter(
    (run) => run.name === undefined || run.id === undefined || latest.get(run.name) === run,
  )
}

/** Las conclusiones de un check que son un rojo. `cancelled` no está: un check cancelado no
 *  dice nada del código —alguien o algo lo cortó— y se arregla relanzándolo, no con un cambio
 *  (`isCancelledCheck`). */
export const RED_CHECK_CONCLUSIONS = [
  'failure',
  'timed_out',
  'action_required',
  'startup_failure',
] as const

export const isRedCheck = (run: { conclusion: string | null }): boolean =>
  (RED_CHECK_CONCLUSIONS as readonly string[]).includes(run.conclusion ?? '')

export const isCancelledCheck = (run: { status: string; conclusion: string | null }): boolean =>
  run.status === 'completed' && run.conclusion === 'cancelled'

/** Checks + statuses del commit → un solo estado, con el criterio de un `statusCheckRollup`:
 *  cualquier rojo gana, después cualquier pendiente (con los checks que exige la protección de la rama y el head aún no reportó), después cualquier cancelado; sin nada,
 *  vacío. De cada check cuenta sólo su última corrida (`latestCheckRuns`). Un cancelado no es
 *  verde —el commit quedó sin verificar— ni pendiente —nadie lo va a terminar—: es su propio
 *  estado, `cancelled`, y se arregla relanzándolo.
 *
 *  Los workflow runs sólo suman pendientes: uno en cola (esperando runner, o un `needs`) todavía
 *  no creó sus check-runs, y sin él el rollup daba verde con los checks rápidos ya terminados.
 *  Uno terminado ya está en sus check-runs, con su conclusión. */
export function rollupCi(
  checkRuns: Array<{ id?: number; name?: string; status: string; conclusion: string | null }>,
  statuses: string[],
  workflowRuns: Array<{ status: string }> = [],
  required: { contexts: string[]; statusContexts: string[] } = { contexts: [], statusContexts: [] },
): string {
  // Un check que la protección de la rama exige y el head todavía no reportó (ni como check-run ni
  // como status) es un pendiente: sin él, el head recién pusheado daba verde con el CI rápido.
  const seen = new Set([
    ...checkRuns.map((run) => run.name).filter((name) => name !== undefined),
    ...required.statusContexts,
  ])
  const missing = required.contexts.filter((context) => !seen.has(context))
  const states = [
    ...missing.map(() => 'pending'),
    ...latestCheckRuns(checkRuns).map((run) =>
      run.status !== 'completed'
        ? 'pending'
        : isRedCheck(run)
          ? 'failure'
          : isCancelledCheck(run)
            ? 'cancelled'
            : 'success',
    ),
    ...statuses.map((state) => (state === 'error' ? 'failure' : state)),
    ...workflowRuns.filter((run) => run.status !== 'completed').map(() => 'pending'),
  ]
  if (states.length === 0) return ''
  if (states.includes('failure')) return 'failure'
  if (states.includes('pending')) return 'pending'
  if (states.includes('cancelled')) return 'cancelled'
  return 'success'
}

/**
 * Un bloque por hilo SIN resolver — el hilo entero (pedido + respuestas), fechado por su último
 * mensaje. Un hilo resuelto no aparece: resolverlo es la forma de decir "atendido" (igual que en
 * ia-flow). La cabecera lleva el `thread <id>` para responderlo o resolverlo.
 */
function unresolvedThreads(threads: RawThread[], label: string): Comment[] {
  return threads.flatMap((thread) => {
    const messages = (thread.comments?.nodes ?? []).filter((c) => c.body?.trim())
    const last = messages[messages.length - 1]
    if (thread.isResolved || !last) return []
    const where = thread.path
      ? ` · ${thread.path}${thread.line != null ? `:${thread.line}` : ''}`
      : ''
    return [
      {
        createdAt: last.createdAt,
        origin: `${label} · review${where} · thread ${thread.id}`,
        author: messages[0]?.author?.login,
        body: messages
          .map((c) => `**${c.author?.login ?? 'alguien'}:** ${c.body?.trim()}`)
          .join('\n\n'),
      },
    ]
  })
}

const fromRaw = (origin: string) => (c: RawComment) => ({
  createdAt: c.created_at,
  origin,
  author: c.user?.login ?? undefined,
  body: c.body ?? '',
})

/** El timeline de la task: los comentarios del issue y, con PR abierto, los del PR, sus hilos
 *  sin resolver y sus reviews. */
/** Lo que lee el timeline de una task: los comentarios del issue y, con PR, los del PR, sus threads
 *  sin resolver y sus reviews. */
export interface TimelineInput {
  issueComments?: RawComment[]
  pr?: number
  prComments?: RawComment[]
  threads?: RawThread[]
  reviews?: RawReview[]
}

export function taskTimeline(input: TimelineInput): string {
  return formatComments(timelineEntries(input))
}

/**
 * Sólo lo que llegó después de `since` (ISO): las novedades desde la última corrida, para que un
 * agente que vuelve sobre la task empiece por ahí y no relea todo el timeline. Vacío si no hay nada
 * nuevo.
 */
export function taskNews(input: TimelineInput, since: string): string {
  const from = Date.parse(since)
  if (Number.isNaN(from)) return formatComments(timelineEntries(input))
  return formatComments(timelineEntries(input).filter((c) => Date.parse(c.createdAt) > from))
}

function timelineEntries(input: TimelineInput): Comment[] {
  const comments: Comment[] = (input.issueComments ?? []).map(fromRaw('issue'))
  if (input.pr !== undefined) {
    const label = `PR #${input.pr}`
    comments.push(
      ...(input.prComments ?? []).map(fromRaw(label)),
      ...unresolvedThreads(input.threads ?? [], label),
      ...(input.reviews ?? [])
        .filter((r) => r.submitted_at)
        .map((r) => ({
          createdAt: r.submitted_at as string,
          origin: `${label} · review · ${r.state.toLowerCase()}`,
          author: r.user?.login ?? undefined,
          body: r.body ?? '',
        })),
    )
  }
  return comments
}
