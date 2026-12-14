/**
 * El workspace de una máquina: clones persistentes en `<root>/repos` y un worktree por task en
 * `<root>/worktrees`, con la identidad de GitHub de esa máquina para clonar y traer. Lo arman el
 * runner (`boot.ts`) y el host de providers (`--host`, `providers/providerHost.ts`): cada uno el
 * suyo, en su disco. La identidad y la llave con que commitean los agentes salen del entorno de
 * esa máquina (`gitIdentity.ts`).
 */
import { join } from 'node:path'
import {
  type GithubTokenResolver,
  NodeShellRunner,
  type ShellRunner,
  type WorkspaceLogger,
  WorkspaceManager,
  WorkspaceSession,
} from '@ia-flow/workspace'
import { defaultWorkspaceRoot } from '../config/runnerHome.js'
import { gitIdentityFromEnv } from './gitIdentity.js'
import { workspaceTargetFor } from './workspaceTarget.js'

/** Los logs del `WorkspaceManager` por el log del runner: `[workspace] <mensaje> <contexto>`. */
function workspaceLogger(log: (line: string) => void): WorkspaceLogger {
  const line = (level: string) => (obj: object, msg?: string) =>
    log(`[workspace${level === 'info' ? '' : ` ${level}`}] ${msg ?? ''} ${JSON.stringify(obj)}`)
  return { info: line('info'), debug: () => {}, warn: line('warn'), error: line('error') }
}

export function mountWorkspace(opts: {
  root?: string
  /** El token de cada operación de red, con su repo (el runner: el de la instalación del repo). */
  githubToken: GithubTokenResolver
  log: (line: string) => void
  /** De dónde sale la identidad de git (default `process.env`). */
  env?: Record<string, string | undefined>
  /** Inyectables para los tests: los `git` del workspace y si la llave está en disco. */
  shell?: ShellRunner
  exists?: (path: string) => boolean
  /** De dónde clonar (tests: un remoto local). Default GitHub. */
  cloneUrl?: (repo: { githubOwner: string; githubRepo: string }) => string
}): { workspace: WorkspaceManager; session: WorkspaceSession } {
  // Sin `WORKSPACE_DIR`: <IA_FLOW_HOME>/workspaces.
  const root = opts.root ?? defaultWorkspaceRoot()
  const git = gitIdentityFromEnv(opts.env, opts.exists)
  opts.log(`[workspace${git.warn ? ' warn' : ''}] ${git.summary}`)
  const workspace = new WorkspaceManager(opts.shell ?? new NodeShellRunner(), {
    ...git.identity,
    ...(opts.exists ? { exists: opts.exists } : {}),
    ...(opts.cloneUrl ? { cloneUrl: opts.cloneUrl } : {}),
    reposBase: join(root, 'repos'),
    worktreeBase: join(root, 'worktrees'),
    githubToken: opts.githubToken,
    // Un PR lo puede pushear otro (un humano, otra máquina): el reviewer tiene que ver el
    // último commit, no el que quedó en el worktree de una corrida anterior.
    syncBranchWithRemote: true,
    log: workspaceLogger(opts.log),
  })
  return { workspace, session: new WorkspaceSession(workspace, workspaceTargetFor) }
}
