/**
 * Lo que ejecuta una propuesta confirmada en Slack: el MISMO camino que la confirmación de la web
 * (`TaskActions`, `BoardMoves`), que revalida la tarea —que la acción aplique, que no haya un agente
 * trabajando— y el permiso de escritura. La diferencia es la identidad: desde Slack no hay token de
 * la persona, así que se escribe con el cliente del runner para el repo A NOMBRE del login de quien
 * hizo clic (`onBehalfOf`): GitHub ve al runner como autor, y el permiso que cuenta es el de ese
 * login.
 */
import type { GithubClient } from '@ia-flow/github-api'
import { type AssistantProposal, type CreateIssueRequest, proposalKind } from '@ia-flow/shared'
import type { SlackProposalExecutor } from '../assistant/slack/SlackProposals.js'
import type { BoardMoves } from './BoardMoves.js'
import { assertLoginCanPush, type GithubActor, parseRef } from './pushAccess.js'
import { TaskActionError } from './TaskActionError.js'
import type { TaskActions } from './TaskActions.js'

export interface SlackProposalExecutorDeps {
  actions: Pick<TaskActions, 'run'>
  moves: Pick<BoardMoves, 'move' | 'labels' | 'add'>
  /** El cliente del runner para un repo. */
  githubForRepo(owner: string, repo: string): GithubClient
}

const OWNER_REPO = /^([\w.-]+)\/([\w.-]+)$/

/** Lo que el runner escribe a nombre de alguien lleva quién lo confirmó: en GitHub el autor es él.
 *  El link al mensaje de Slack, sólo en un repo privado (`isPrivate`). */
export function signedBy(text: string, login: string, link?: string): string {
  const where = link ? `[desde Slack](${link})` : 'desde Slack'
  return `${text.trimEnd()}\n\n_Confirmado ${where} por @${login}._`
}

/** El repo de una propuesta: el de su tarea, el del issue a sumar o donde se abre el nuevo. */
export function repoOfProposal(proposal: AssistantProposal): { owner: string; repo: string } {
  switch (proposalKind(proposal)) {
    case 'issue': {
      const match = OWNER_REPO.exec((proposal as { repo: string }).repo)
      if (!match) throw new TaskActionError('la propuesta no trae un repo owner/repo', 400)
      return { owner: match[1] as string, repo: match[2] as string }
    }
    case 'add_to_board':
      return parseRef((proposal as { issue: string }).issue)
    default:
      return parseRef((proposal as { ref: string }).ref)
  }
}

/** Si GitHub dice que el repo es privado. Ante cualquier duda (no contesta, otra cosa), no. */
async function isPrivate(client: GithubClient, owner: string, repo: string): Promise<boolean> {
  const data = await client
    .requestJson<{ private?: unknown }>(`/repos/${owner}/${repo}`)
    .catch(() => undefined)
  return data?.private === true
}

/** Abre el issue con el cliente del runner (el autor en GitHub es el runner). */
async function openIssue(client: GithubClient, request: CreateIssueRequest): Promise<number> {
  const created = await client.requestJson<{ number?: number }>(`/repos/${request.repo}/issues`, {
    method: 'POST',
    body: JSON.stringify({
      title: request.title,
      body: request.body,
      ...(request.labels?.length ? { labels: request.labels } : {}),
    }),
  })
  if (typeof created?.number !== 'number') {
    throw new TaskActionError(`GitHub no abrió el issue en ${request.repo}`, 502)
  }
  return created.number
}

type Proposal<K> = Extract<AssistantProposal, K>
type OnBehalf = Extract<GithubActor, { onBehalfOf: true }> & { link?: string }

/** Abre el issue a nombre de `as` y, si se pidió, lo suma al board. */
async function executeIssue(
  deps: SlackProposalExecutorDeps,
  issue: Proposal<{ kind: 'issue' }>,
  as: OnBehalf,
): Promise<string> {
  await assertLoginCanPush(as.client, repoOfProposal(issue), as.login)
  const number = await openIssue(as.client, {
    ...issue,
    body: signedBy(issue.body, as.login, as.link),
  })
  const ref = `${issue.repo}#${number}`
  if (!issue.board) return `${ref} abierto`
  try {
    const added = await deps.moves.add({ ...issue.board, issue: ref }, as)
    return `${ref} abierto y ${added.message}`
  } catch (err) {
    // El issue ya existe: que la persona no lo reintente y lo duplique.
    return `${ref} abierto, pero no quedó en el board: ${err instanceof Error ? err.message : String(err)}`
  }
}

async function executeProposal(
  deps: SlackProposalExecutorDeps,
  proposal: AssistantProposal,
  as: OnBehalf,
): Promise<string> {
  switch (proposalKind(proposal)) {
    case 'move': {
      const move = proposal as Proposal<{ kind: 'move' }>
      return (await deps.moves.move(move.ref, move.status, as)).message
    }
    case 'labels': {
      const { ref, add, remove } = proposal as Proposal<{ kind: 'labels' }>
      return (
        await deps.moves.labels(ref, { ...(add ? { add } : {}), ...(remove ? { remove } : {}) }, as)
      ).message
    }
    case 'add_to_board': {
      const { issue, project_id, status } = proposal as Proposal<{ kind: 'add_to_board' }>
      const request = {
        issue,
        ...(project_id ? { project_id } : {}),
        ...(status ? { status } : {}),
      }
      return (await deps.moves.add(request, as)).message
    }
    case 'issue':
      return executeIssue(deps, proposal as Proposal<{ kind: 'issue' }>, as)
    default: {
      const { ref, action, comment, pr } = proposal as Proposal<{ action: string }>
      const request = {
        action,
        ...(comment ? { comment: signedBy(comment, as.login, as.link) } : {}),
        ...(pr ? { pr } : {}),
      }
      return (await deps.actions.run(ref, request, as)).message
    }
  }
}

export function slackProposalExecutor(deps: SlackProposalExecutorDeps): SlackProposalExecutor {
  return {
    repoOf: repoOfProposal,
    assertCanPush: (target, login) =>
      assertLoginCanPush(deps.githubForRepo(target.owner, target.repo), target, login),
    async execute(proposal, { login, link }) {
      const { owner, repo } = repoOfProposal(proposal)
      const client = deps.githubForRepo(owner, repo)
      // El link dice el workspace, el canal y el mensaje: en un repo público (o si no se sabe) no va.
      const linked = link && (await isPrivate(client, owner, repo)) ? link : undefined
      return executeProposal(deps, proposal, {
        client,
        login,
        onBehalfOf: true,
        ...(linked ? { link: linked } : {}),
      })
    },
  }
}
