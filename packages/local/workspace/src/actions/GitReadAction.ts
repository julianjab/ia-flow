import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { assertGitVersion, runGitRead } from '../gitProcess.js'
import {
  argv,
  commitArgs,
  GIT_LIMITS,
  type GitReadTool,
  isAncestorArgs,
  originContainsArgs,
  parsePath,
  parsePattern,
  parseRev,
  parseSince,
  type RevSpec,
  resolveArgs,
  revArg,
  shaFrom,
} from '../gitRead.js'
import type { WorkspaceSession } from './WorkspaceSession.js'

const rev = (what: string) =>
  z.string().describe(`${what}: HEAD, origin/<rama> o un hash, con ~N o ^ opcional`)
const path = z.string().describe('Ruta relativa a la raíz del repo (archivo o carpeta)')

const INPUTS = {
  git_log: z.strictObject({
    rev: rev('Desde dónde').optional(),
    path: path.optional(),
    max_count: z.number().int().positive().max(GIT_LIMITS.maxCount).optional(),
    since: z.string().optional().describe('YYYY-MM-DD'),
    detail: z.enum(['oneline', 'stat']).optional(),
    added_or_removed: z
      .string()
      .optional()
      .describe('Commits que agregan o sacan este texto literal (-S)'),
    changed_matching: z
      .string()
      .optional()
      .describe('Commits cuyo diff tiene líneas que matchean esta regex (-G)'),
  }),
  git_show: z.strictObject({
    rev: rev('El commit'),
    path: path.optional().describe('Con esto, el archivo en ese commit en vez del commit'),
    detail: z.enum(['stat', 'name-only']).optional(),
  }),
  git_diff: z.strictObject({
    from: rev('Base'),
    to: rev('Contra qué').optional(),
    path: path.optional(),
    detail: z.enum(['stat', 'name-only']).optional(),
  }),
  git_blame: z.strictObject({
    path: path,
    rev: rev('En qué commit').optional(),
    from_line: z.number().int().positive(),
    to_line: z.number().int().positive(),
  }),
  git_ls_files: z.strictObject({
    rev: rev('En qué commit').optional(),
    path: path.optional(),
  }),
} as const

const DESCRIPTIONS: Record<GitReadTool, string> = {
  git_log: `La historia del repo: commits desde \`rev\` (default HEAD), de una ruta, desde una fecha, o los que agregan/sacan un texto. Hasta ${GIT_LIMITS.maxCount}.`,
  git_show: 'Un commit (mensaje y diff), o un archivo tal como estaba en ese commit (`path`).',
  git_diff:
    'Las diferencias entre dos commits (`from`..`to`, default HEAD), de todo o de una ruta.',
  git_blame: `Quién y en qué commit cambió cada línea de un archivo (hasta ${GIT_LIMITS.blameLines} líneas por llamada).`,
  git_ls_files: 'Los archivos del repo en un commit (default HEAD), de todo o de una carpeta.',
}

type Inputs = { [K in GitReadTool]: z.infer<(typeof INPUTS)[K]> }

/**
 * Una `git_*` de solo lectura sobre el directorio de la corrida (el worktree de la task o la copia
 * de `createSnapshot`). Lee objetos, nunca el worktree ni el índice; cada rev se resuelve a un SHA
 * antes de usarlo (ver `gitRead.ts`).
 */
export class GitReadAction<K extends GitReadTool> extends Action<(typeof INPUTS)[K], string> {
  readonly description: string
  readonly input: (typeof INPUTS)[K]
  override readonly sideEffects = 'none' as const
  override readonly workspace = true

  constructor(
    readonly tool: K,
    private readonly session: Pick<WorkspaceSession, 'dirFor'>,
  ) {
    super({ id: tool })
    this.input = INPUTS[tool]
    this.description = DESCRIPTIONS[tool]
  }

  async execute(input: Inputs[K], ctx: PipelineExecutionContext): Promise<string> {
    const dir = await this.session.dirFor(ctx)
    await assertGitVersion(dir)
    const args = await this.argsFor(dir, input)
    const { stdout, truncated } = await runGitRead(dir, args)
    const body = stdout.trim() || '(sin resultados)'
    return truncated
      ? `${body}\n\n[cortado en ${GIT_LIMITS.outputBytes / 1024} KB: acotá con path, max_count o detail]`
      : body
  }

  private async argsFor(dir: string, raw: Inputs[K]): Promise<string[]> {
    const sha = async (value: string | undefined) => {
      const spec: RevSpec = parseRev(value ?? 'HEAD')
      const { stdout } = await runGitRead(dir, resolveArgs(spec)).catch(() => ({ stdout: '' }))
      const resolved = shaFrom(spec, stdout)
      if (spec.kind === 'hash') await assertReadable(dir, spec.prefix, resolved)
      return revArg(resolved, spec)
    }
    const optPath = (value: string | undefined) => (value ? parsePath(value) : undefined)
    switch (this.tool) {
      case 'git_log': {
        const input = raw as Inputs['git_log']
        if (input.added_or_removed && input.changed_matching) {
          throw new Error('added_or_removed o changed_matching, no los dos')
        }
        const pickaxe = input.added_or_removed
          ? { kind: 'S' as const, pattern: parsePattern(input.added_or_removed) }
          : input.changed_matching
            ? { kind: 'G' as const, pattern: parsePattern(input.changed_matching) }
            : undefined
        const path = optPath(input.path)
        return argv.log({
          rev: await sha(input.rev),
          maxCount: input.max_count ?? 30,
          ...(path ? { path } : {}),
          ...(input.since ? { since: parseSince(input.since) } : {}),
          ...(input.detail ? { detail: input.detail } : {}),
          ...(pickaxe ? { pickaxe } : {}),
        })
      }
      case 'git_show': {
        const input = raw as Inputs['git_show']
        const path = optPath(input.path)
        return argv.show({
          rev: await sha(input.rev),
          ...(path ? { path } : {}),
          ...(input.detail ? { detail: input.detail } : {}),
        })
      }
      case 'git_diff': {
        const input = raw as Inputs['git_diff']
        const path = optPath(input.path)
        return argv.diff({
          from: await sha(input.from),
          to: await sha(input.to),
          ...(path ? { path } : {}),
          ...(input.detail ? { detail: input.detail } : {}),
        })
      }
      case 'git_blame': {
        const input = raw as Inputs['git_blame']
        if (input.to_line < input.from_line) throw new Error('to_line antes de from_line')
        return argv.blame({
          rev: await sha(input.rev),
          path: parsePath(input.path),
          from: input.from_line,
          to: input.to_line,
        })
      }
      default: {
        const input = raw as Inputs['git_ls_files']
        const path = optPath(input.path)
        return argv.lsFiles({ rev: await sha(input.rev), ...(path ? { path } : {}) })
      }
    }
  }
}

/** Que un hash sea un commit alcanzable desde HEAD o desde una rama de `origin`: no el de la
 *  rama local de otra task del mismo clone, sin pushear. */
async function assertReadable(dir: string, asked: string, sha: string): Promise<void> {
  const commit = await runGitRead(dir, commitArgs(sha)).catch(() => ({ stdout: '' }))
  if (commit.stdout.trim() !== sha) throw new Error(`rev ${asked}: no es un commit`)
  const fromHead = await runGitRead(dir, isAncestorArgs(sha)).then(
    () => true,
    () => false,
  )
  if (fromHead) return
  const fromOrigin = await runGitRead(dir, originContainsArgs(sha)).catch(() => ({ stdout: '' }))
  if (fromOrigin.stdout.trim()) return
  throw new Error(`rev ${asked}: no se llega desde HEAD ni desde una rama de origin`)
}

/** Las cinco `git_*` sobre la sesión (o el directorio fijo) de la corrida. */
export function gitReadActions(session: Pick<WorkspaceSession, 'dirFor'>): Action[] {
  return (['git_log', 'git_show', 'git_diff', 'git_blame', 'git_ls_files'] as const).map(
    (tool) => new GitReadAction(tool, session),
  )
}
