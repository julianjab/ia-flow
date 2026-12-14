import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { writeSection } from './issueSection.js'
import { type GithubProjectContext, resolveRepo } from './repoCatalog.js'

const Input = z.strictObject({
  repo: z
    .string()
    .min(1)
    .describe('Repo del catálogo del proyecto (ej. "subscriptions"). El owner sale del proyecto.'),
  title: z.string().min(1).describe('Título del issue'),
  body: z.string().describe('Body en markdown'),
  labels: z.array(z.string().min(1)).optional().describe('Labels a aplicar al crearlo'),
})

/** El issue recién creado, como lo ve `onCreated`. */
export interface CreatedIssue {
  owner: string
  repo: string
  number: number
  url: string
}

/** Lo que quien registra la acción le suma según el evento que la corre, sin que el agente lo
 *  pida: p. ej. el runner, ante un pedido de Slack, vincula el hilo con el issue. */
export interface CreateGithubIssueHooks {
  /** Bloques gestionados (`<!-- ia-flow:<id> -->`) a escribir en el body al crearlo. Si falla, el
   *  issue no se crea. */
  sections?: (ctx: PipelineExecutionContext) => Promise<Array<{ id: string; markdown: string }>>
  /** Después de crearlo. Si falla, el issue ya existe: el error vuelve como `notice`. */
  onCreated?: (issue: CreatedIssue, ctx: PipelineExecutionContext) => Promise<void>
}

/**
 * `create_github_issue` de ia-flow, mismo contrato: crea el issue y devuelve lo que las demás
 * tools necesitan para enlazarlo — `issueId` (node id, para `add_to_project` y
 * `mark_blocked_by`) y `numericId` (para `add_sub_issue`).
 */
export class CreateGithubIssueAction extends Action<typeof Input> {
  readonly description =
    'Crea un issue en un repo del proyecto. Para verlo en el board, seguí con add_to_project. Devuelve issueId (node id), issueNumber y numericId.'
  readonly input = Input

  constructor(
    private readonly project: GithubProjectContext,
    private readonly hooks: CreateGithubIssueHooks = {},
  ) {
    super({ id: 'create_github_issue' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext) {
    const { owner, repo } = resolveRepo(this.project, input.repo)
    const sections = (await this.hooks.sections?.(ctx)) ?? []
    const body = sections.reduce(
      (text, section) => writeSection(text, section.id, section.markdown),
      input.body,
    )
    const issue = await this.project.client.requestJson<{
      node_id: string
      number: number
      id: number
      html_url: string
    }>(`/repos/${owner}/${repo}/issues`, {
      method: 'POST',
      body: JSON.stringify({ title: input.title, body, labels: input.labels }),
    })
    const notice = await this.hooks
      .onCreated?.({ owner, repo, number: issue.number, url: issue.html_url }, ctx)
      .then(
        () => undefined,
        (error: unknown) => `issue creado, pero ${(error as Error).message}`,
      )
    return JSON.stringify({
      issueId: issue.node_id,
      issueNumber: issue.number,
      numericId: issue.id,
      owner,
      repo,
      ...(notice ? { notice } : {}),
    })
  }
}
