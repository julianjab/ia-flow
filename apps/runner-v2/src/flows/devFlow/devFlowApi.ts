/**
 * `/api/app/installations/:installation/dev-flow`: el interruptor por repo del flujo de desarrollo
 * (T69), para el admin de la instalación (el mismo control que el lienzo). La lista son los repos
 * que la instalación ve, cada uno con su fila si la tiene; un repo sin CI no se prende.
 */
import {
  DEV_FLOW_REPO,
  DevFlowPauseInputSchema,
  type DevFlowRepo,
  DevFlowRepoInputSchema,
  type DevFlowResponse,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { github } from '../appFlowsApi.js'
import { canvasIssues } from '../canvas/canvasIssues.js'
import type { GithubAppAccess } from '../GithubAppAccess.js'
import type { DevFlowStore } from './DevFlowStore.js'

const PUBLIC = { public: true }

export interface DevFlowRoutes {
  base: string
  installation: number
  /** Admin de la instalación de este runner, o tira. */
  admitted: (req: ApiRequest) => Promise<void>
  store: DevFlowStore
  access: Pick<GithubAppAccess, 'repos' | 'hasCi'>
  log: (line: string) => void
}

export function registerDevFlowRoutes(router: ApiRouter, options: DevFlowRoutes): void {
  const { base, installation, store } = options

  const snapshot = async (): Promise<DevFlowResponse> => {
    const seen = await github(() => options.access.repos(installation))
    const rows = new Map(store.list(installation).map((row) => [row.repo, row]))
    const repos: DevFlowRepo[] = [...new Set([...seen, ...rows.keys()])].sort().map((repo) => {
      const row = rows.get(repo)
      return row ? { ...row } : { repo, enabled: false, notes: '' }
    })
    return { paused: store.paused(installation), repos }
  }

  router.get(
    `${base}/dev-flow`,
    async (req): Promise<DevFlowResponse> => {
      await options.admitted(req)
      return snapshot()
    },
    PUBLIC,
  )

  router.post(
    `${base}/dev-flow/:owner/:repo`,
    async (req): Promise<DevFlowRepo> => {
      await options.admitted(req)
      const repo = `${req.params.owner}/${req.params.repo}`
      if (!DEV_FLOW_REPO.test(repo)) throw new HttpError(400, 'Ese no es un repo (owner/nombre)')
      const parsed = DevFlowRepoInputSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
      if (parsed.data.enabled) {
        const seen = await github(() => options.access.repos(installation))
        if (!seen.includes(repo)) throw new HttpError(404, `La App no ve ${repo}`)
        if (!(await github(() => options.access.hasCi(installation, repo)))) {
          throw new HttpError(
            409,
            `${repo} no tiene CI: agrega un workflow de GitHub Actions primero`,
          )
        }
      }
      const saved = store.set(installation, repo, parsed.data)
      options.log(`dev-flow: ${repo} ${saved.enabled ? 'prendido' : 'apagado'}`)
      return saved
    },
    PUBLIC,
  )

  router.post(
    `${base}/dev-flow/pause`,
    async (req): Promise<DevFlowResponse> => {
      await options.admitted(req)
      const parsed = DevFlowPauseInputSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
      store.setPaused(installation, parsed.data.paused)
      options.log(`dev-flow: ${parsed.data.paused ? 'pausado' : 'reanudado'}`)
      return snapshot()
    },
    PUBLIC,
  )
}
