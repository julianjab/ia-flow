/**
 * `suggest_owners`: los dueños sugeridos de un cambio en un repo del proyecto, para asignar el
 * issue (`update_issue { addAssignees }`) o pedir review. Junta el CODEOWNERS de la rama por
 * defecto (la regla de más abajo gana) con quién escribió el código que se toca: `git blame` por
 * GraphQL para un archivo, los commits recientes por ruta para una carpeta (blame no acepta
 * carpetas). Los equipos se informan pero no se expanden a personas. Los bots no cuentan.
 */
import { Action } from '@ia-flow/agent-engine'
import { GithubApiError } from '@ia-flow/github-api'
import { z } from 'zod'
import {
  CODEOWNERS_LOCATIONS,
  type PathAuthorship,
  parseCodeOwners,
  rankOwners,
  sharesOf,
} from './codeOwners.js'
import { type GithubProjectContext, resolveRepo } from './repoCatalog.js'

export const SuggestOwnersInput = z.strictObject({
  repo: z
    .string()
    .min(1)
    .describe('Repo del catálogo del proyecto (ej. "tienda-web"). El owner sale del proyecto.'),
  paths: z
    .array(z.string().min(1).max(300))
    .min(1)
    .max(20)
    .describe('Rutas (archivos o carpetas) que toca el cambio, relativas a la raíz del repo'),
  limit: z.number().int().min(1).max(10).optional().describe('Cuántos dueños devolver (5)'),
})
export type SuggestOwnersInput = z.infer<typeof SuggestOwnersInput>

/** Commits recientes por ruta que se miran cuando no hay blame. */
const RECENT_COMMITS = 30

const BLAME_QUERY = `query($owner: String!, $repo: String!, $path: String!) {
  repository(owner: $owner, name: $repo) {
    defaultBranchRef { target { ... on Commit { blame(path: $path) { ranges {
      startingLine endingLine commit { author { user { login } } }
    } } } } }
  }
}`

interface BlameData {
  repository?: {
    defaultBranchRef?: {
      target?: {
        blame?: {
          ranges: Array<{
            startingLine: number
            endingLine: number
            commit?: { author?: { user?: { login?: string } | null } | null } | null
          }>
        }
      } | null
    } | null
  } | null
}

type CommitList = Array<{ author?: { login?: string; type?: string } | null }>

const cleanPath = (path: string) => path.trim().replace(/^\/+/, '').replace(/\/+$/, '')

export class SuggestOwnersAction extends Action<typeof SuggestOwnersInput> {
  readonly description =
    'Sugiere los dueños (logins de GitHub) de un cambio en un repo del proyecto, por CODEOWNERS y por quién escribió el código de esas rutas. Devuelve { owners: [{ login, kind, why }] }; kind "team" no se puede asignar a un issue.'
  readonly input = SuggestOwnersInput

  constructor(private readonly project: GithubProjectContext) {
    super({ id: 'suggest_owners' })
  }

  async execute(input: SuggestOwnersInput): Promise<string> {
    const { owner, repo } = resolveRepo(this.project, input.repo)
    const paths = [...new Set(input.paths.map(cleanPath).filter((path) => path.length > 0))]
    if (paths.some((path) => path.split('/').includes('..'))) {
      throw new Error('suggest_owners: una ruta no puede tener ".."')
    }
    const [codeOwners, authorship] = await Promise.all([
      this.codeOwners(owner, repo),
      Promise.all(paths.map((path) => this.authorship(owner, repo, path))),
    ])
    const owners = rankOwners(
      parseCodeOwners(codeOwners ?? ''),
      paths,
      authorship.filter((a): a is PathAuthorship => a !== undefined),
      input.limit ?? 5,
    )
    return JSON.stringify({
      repo: `${owner}/${repo}`,
      codeowners: codeOwners !== undefined,
      owners,
    })
  }

  /** El texto del CODEOWNERS que vale (el primero de `CODEOWNERS_LOCATIONS`), o nada. */
  private async codeOwners(owner: string, repo: string): Promise<string | undefined> {
    for (const location of CODEOWNERS_LOCATIONS) {
      const res = await this.project.client.request(
        `/repos/${owner}/${repo}/contents/${location}`,
        { headers: { Accept: 'application/vnd.github.raw' } },
      )
      if (res.status === 404) continue
      if (!res.ok) {
        throw new Error(
          `suggest_owners: ${location} → ${res.status}: ${(await res.text()).slice(0, 200)}`,
        )
      }
      return res.text()
    }
    return undefined
  }

  /** Quién escribió `path`: blame si es un archivo; si blame no puede (una carpeta, un archivo
   *  que no está en la rama por defecto), los commits recientes que la tocan. */
  private async authorship(
    owner: string,
    repo: string,
    path: string,
  ): Promise<PathAuthorship | undefined> {
    const blame = await this.blame(owner, repo, path)
    if (blame) return { path, source: 'blame', shares: blame }
    const commits = await this.project.client.requestJson<CommitList>(
      `/repos/${owner}/${repo}/commits?path=${encodeURIComponent(path)}&per_page=${RECENT_COMMITS}`,
    )
    const shares = sharesOf(
      commits.flatMap(({ author }) =>
        author?.login ? [{ login: author.login, weight: 1, type: author.type }] : [],
      ),
    )
    return Object.keys(shares).length > 0 ? { path, source: 'commits', shares } : undefined
  }

  private async blame(owner: string, repo: string, path: string) {
    let data: BlameData
    try {
      data = await this.project.client.graphql<BlameData>(BLAME_QUERY, { owner, repo, path })
    } catch (err) {
      // Un `errors` de GraphQL (la ruta es una carpeta o no existe) cae a los commits; la cuota
      // agotada o un 5xx (`GithubApiError`) no son de la ruta: suben.
      if (err instanceof GithubApiError) throw err
      return undefined
    }
    const ranges = data.repository?.defaultBranchRef?.target?.blame?.ranges ?? []
    const shares = sharesOf(
      ranges.flatMap((range) => {
        const login = range.commit?.author?.user?.login
        return login ? [{ login, weight: range.endingLine - range.startingLine + 1 }] : []
      }),
    )
    return Object.keys(shares).length > 0 ? shares : undefined
  }
}
