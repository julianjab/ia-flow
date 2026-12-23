/**
 * Quién puede tocar una tarea desde la bandeja: la ref que se pide y el permiso de escritura de la
 * persona en su repo, preguntándole a GitHub con SU token. Desde Slack no hay token de la persona:
 * el runner actúa con su identidad A NOMBRE de un login (`onBehalfOf`), y entonces se le pregunta a
 * GitHub por el permiso de ESE login, no por el del runner.
 */
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { TaskActionError } from './TaskActionError.js'

/**
 * Quien pide el cambio. Con `token`, la persona con su propio token (la web): lo que se escribe en
 * GitHub queda a su nombre. Con `onBehalfOf`, el cliente del runner para el repo y el login de
 * quien confirmó (un clic en Slack): GitHub ve al runner como autor, y el permiso que cuenta es el
 * de ese login.
 */
export type GithubActor =
  | { token: string; login: string }
  | { client: GithubClient; login: string; onBehalfOf: true }

/** El cliente con el que se escribe por `actor`. */
export function actorClient(actor: GithubActor, fetchImpl?: typeof fetch): GithubClient {
  if ('onBehalfOf' in actor) return actor.client
  return new GithubClient({
    auth: new GithubTokenAuth(actor.token),
    ...(fetchImpl ? { fetchImpl } : {}),
  })
}

/** Los permisos de un colaborador que dejan escribir en el repo. */
const WRITE_PERMISSIONS = new Set(['admin', 'maintain', 'write'])

/**
 * Que `login` pueda escribir en el repo, preguntándole a GitHub con el cliente del runner
 * (`collaborators/{login}/permission`). Falla cerrado: si GitHub no contesta, contesta otra cosa o
 * el login no es colaborador, no hay permiso.
 */
export async function assertLoginCanPush(
  client: GithubClient,
  target: Pick<IssueTarget, 'owner' | 'repo'>,
  login: string,
): Promise<void> {
  const denied = () =>
    new TaskActionError(
      `${login} no tiene permiso de escritura en ${target.owner}/${target.repo}`,
      403,
    )
  const res = await client
    .request(
      `/repos/${target.owner}/${target.repo}/collaborators/${encodeURIComponent(login)}/permission`,
    )
    .catch(() => undefined)
  if (!res?.ok) {
    if (res?.status === 404) throw denied()
    throw new TaskActionError(
      `no pude consultar el permiso de ${login} en ${target.owner}/${target.repo}: no se ejecuta nada`,
      503,
    )
  }
  const body = (await res.json().catch(() => ({}))) as {
    permission?: string
    user?: { login?: string }
  }
  const sameLogin = body.user?.login?.toLowerCase() === login.toLowerCase()
  if (!sameLogin || !WRITE_PERMISSIONS.has(body.permission ?? '')) throw denied()
}

/** Que `actor` pueda escribir en el repo: con su token, o el login a nombre de quien actúa el runner. */
export async function assertActorCanPush(
  client: GithubClient,
  target: Pick<IssueTarget, 'owner' | 'repo'>,
  actor: GithubActor,
): Promise<void> {
  if ('onBehalfOf' in actor) return assertLoginCanPush(client, target, actor.login)
  return assertCanPush(client, target, actor.login)
}

export interface IssueTarget {
  owner: string
  repo: string
  number: number
}

export function parseRef(ref: string): IssueTarget {
  const match = ref.match(/^([^/\s]+)\/([^#\s]+)#(\d+)$/)
  if (!match) throw new TaskActionError(`"${ref}" no es owner/repo#n`, 400)
  return { owner: match[1] as string, repo: match[2] as string, number: Number(match[3]) }
}

/**
 * Que quien pide la acción pueda escribir en el repo de la tarea. Sin esto, relanzar o parar (que
 * no tocan GitHub) los podría pedir cualquier cuenta: el runner los hace con su propia identidad.
 */
export async function assertCanPush(
  client: GithubClient,
  target: Pick<IssueTarget, 'owner' | 'repo'>,
  login: string,
): Promise<void> {
  const res = await client.request(`/repos/${target.owner}/${target.repo}`)
  const repo = res.ok ? ((await res.json()) as { permissions?: { push?: boolean } }) : undefined
  if (!repo?.permissions?.push) {
    throw new TaskActionError(
      `${login} no tiene permiso de escritura en ${target.owner}/${target.repo}`,
      403,
    )
  }
}
