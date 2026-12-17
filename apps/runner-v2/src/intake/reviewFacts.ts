/**
 * Los hechos de un `pull_request_review` sobre los hilos del PR, para decidir con un `when` sin
 * preguntarle a un modelo: cuántos hilos abrió el review, cuántos siguen sin resolver y de quién,
 * y una lista acotada con sus textos. Puro: los hilos ya los leyó el intake para `task.comments`
 * (`GithubTaskReader.context`), no hay llamada nueva.
 *
 * Un autor es bot por el tipo de cuenta que dice GitHub (`__typename == Bot`), no por el sufijo
 * `[bot]` del login: un agente con cuenta de usuario cuenta como persona. Una cuenta borrada (sin
 * autor, o `ghost`) no es un bot pero tampoco una persona a quien atender: no cuenta como humano.
 * Un hilo desactualizado (`outdated`) sin resolver cuenta como pendiente, como en `task.comments`:
 * GitHub lo sigue mostrando abierto.
 */
import type { RawThread } from '@ia-flow/github-tools'

/** Cuántos hilos van en `threads.list` y cuánto del texto de cada uno. */
export const THREAD_LIST_MAX = 20
export const THREAD_BODY_MAX = 1_000

export interface ThreadFact {
  id: string
  path: string
  line: number | null
  author: string
  authorIsBot: boolean
  /** Lo abrió el review del evento. */
  ofReview: boolean
  /** El primer comentario del hilo (el pedido), hasta `THREAD_BODY_MAX`. */
  body: string
}

export interface ReviewThreadFacts {
  review: { threads: { total: number; unresolved: number; unresolvedHuman: number } }
  threads: {
    unresolved: number
    unresolvedHuman: number
    /** El PR tiene más hilos de los que se leyeron: los conteos pueden quedar cortos. */
    truncated: boolean
    list: ThreadFact[]
  }
}

interface Opened {
  thread: RawThread
  author: string
  authorIsBot: boolean
  /** Lo abrió una persona: ni una App ni una cuenta borrada. */
  human: boolean
  ofReview: boolean
  createdAt: string
  body: string
}

/** El login con que GitHub muestra una cuenta borrada. */
const GHOST = 'ghost'

function opened(thread: RawThread, reviewId: number): Opened {
  const first = thread.comments?.nodes?.[0]
  const author = first?.author?.login ?? ''
  const authorIsBot = first?.author?.type === 'Bot'
  return {
    thread,
    author,
    authorIsBot,
    human: author !== '' && author !== GHOST && !authorIsBot,
    ofReview: first?.pullRequestReview?.databaseId === reviewId,
    createdAt: first?.createdAt ?? '',
    body: (first?.body ?? '').trim(),
  }
}

function clip(text: string): string {
  return text.length > THREAD_BODY_MAX ? `${text.slice(0, THREAD_BODY_MAX)}…(recortado)` : text
}

export function reviewThreadFacts(
  reviewId: number,
  threads: readonly RawThread[],
  total?: number,
): ReviewThreadFacts {
  const all = threads.map((thread) => opened(thread, reviewId))
  const unresolved = all.filter((t) => !t.thread.isResolved)
  const human = (list: Opened[]) => list.filter((t) => t.human).length
  const own = all.filter((t) => t.ofReview)
  const ownUnresolved = own.filter((t) => !t.thread.isResolved)
  // Estable: primero los del review, después por fecha del pedido (y por id si empatan).
  const list = [...unresolved]
    .sort(
      (a, b) =>
        Number(b.ofReview) - Number(a.ofReview) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.thread.id.localeCompare(b.thread.id),
    )
    .slice(0, THREAD_LIST_MAX)
    .map((t) => ({
      id: t.thread.id,
      path: t.thread.path ?? '',
      line: t.thread.line ?? null,
      author: t.author,
      authorIsBot: t.authorIsBot,
      ofReview: t.ofReview,
      body: clip(t.body),
    }))
  return {
    review: {
      threads: {
        total: own.length,
        unresolved: ownUnresolved.length,
        unresolvedHuman: human(ownUnresolved),
      },
    },
    threads: {
      unresolved: unresolved.length,
      unresolvedHuman: human(unresolved),
      truncated: total !== undefined && total > threads.length,
      list,
    },
  }
}
