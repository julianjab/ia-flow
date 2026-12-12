/**
 * Dónde corre la sesión de un agente: el worktree de su task, o —si el evento no trae task, repo
 * y branch (un crudo del lienzo, un webhook genérico)— una carpeta vacía propia de la corrida en
 * `<root>/scratch`. El CLI necesita un directorio; sin task no hay repo que checkoutear.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { PipelineExecutionContext } from '@ia-flow/agent-engine'
import { defaultWorkspaceRoot } from '../config/runnerHome.js'
import { workspaceTargetFor } from './workspaceTarget.js'

/** Dónde van las carpetas de los agentes sin task: `<WORKSPACE_DIR>/scratch`, o la de
 *  `IA_FLOW_HOME` si no se fija. */
export const scratchRoot = (workspaceDir: string | undefined): string =>
  join(workspaceDir ?? defaultWorkspaceRoot(), 'scratch')

function hasWorkspaceTarget(ctx: PipelineExecutionContext): boolean {
  try {
    workspaceTargetFor(ctx)
    return true
  } catch {
    return false
  }
}

export function agentDirFor(
  session: { dirFor(ctx: PipelineExecutionContext): Promise<string> },
  scratchRoot: string,
  makeDir: (dir: string) => Promise<unknown> = (dir) => mkdir(dir, { recursive: true }),
): (ctx: PipelineExecutionContext) => Promise<string> {
  return async (ctx) => {
    if (hasWorkspaceTarget(ctx)) return session.dirFor(ctx)
    const run = (ctx.execution?.id ?? ctx.event.id).replace(/[^\w.-]/g, '_')
    const dir = join(scratchRoot, run)
    await makeDir(dir)
    return dir
  }
}
