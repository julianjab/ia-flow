/**
 * Quién pide una delegación y si puede: el delegado lee un repo con la identidad del runner, así
 * que antes se mira que ESA persona pueda leerlo. Si no, cualquiera del workspace de Slack leería
 * un repo privado a través del agente.
 */
import type { DomainEvent } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { githubLoginOf, type SlackUserDirectory } from '@ia-flow/slack-api'

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/**
 * El login de GitHub de la persona que pidió lo que corre: quien escribió por Slack (un
 * `slack.message`, o un comentario que llegó por un hilo: `slack.author`), según `slack.users`.
 * `undefined` si no vino de una persona por Slack o no está en `slack.users`: sin saber a nombre de
 * quién, no se delega.
 */
export function requesterOf(
  event: DomainEvent<any>,
  users: SlackUserDirectory,
): string | undefined {
  const payload = (event.payload ?? {}) as Record<string, unknown>
  if (event.type === 'slack.message') {
    const author = str(payload.author)
    return author && payload.authorIsBot !== true ? githubLoginOf(author, users) : undefined
  }
  const slack = payload.slack as Record<string, unknown> | undefined
  const author = str(slack?.author)
  return author && slack?.authorIsBot !== true ? githubLoginOf(author, users) : undefined
}

/** Los permisos de un colaborador que dejan leer el repo. */
const READ_PERMISSIONS = new Set(['admin', 'maintain', 'write', 'triage', 'read'])

/**
 * Que `login` pueda leer el repo, preguntándole a GitHub con el cliente del runner
 * (`collaborators/{login}/permission`). Falla cerrado: si no es colaborador, GitHub no contesta o
 * contesta otra cosa, no hay permiso.
 */
export async function assertCanRead(
  client: GithubClient,
  target: { owner: string; repo: string },
  login: string,
): Promise<void> {
  const repo = `${target.owner}/${target.repo}`
  const res = await client
    .request(`/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)
    .catch(() => undefined)
  if (!res?.ok) {
    throw new Error(
      res?.status === 404
        ? `${login} no puede leer ${repo}: no se delega`
        : `no pude consultar si ${login} puede leer ${repo}: no se delega`,
    )
  }
  const body = (await res.json().catch(() => ({}))) as {
    permission?: string
    user?: { login?: string }
  }
  const same = body.user?.login?.toLowerCase() === login.toLowerCase()
  if (!same || !READ_PERMISSIONS.has(body.permission ?? '')) {
    throw new Error(`${login} no puede leer ${repo}: no se delega`)
  }
}
