/**
 * Lo que escribe un subagente con `allowWrite`: las tools de disco del PADRE (`fs_write`,
 * `fs_edit`), sus mismas instancias, corridas con la corrida del padre. Así escriben en el worktree
 * que el padre ya preparó (no se vuelve a sincronizar), y de a una por worktree con las del padre
 * mientras el subagente corre (`WorkspaceSession.withWriteLock`).
 *
 * Una guarda, aunque el padre pueda: el subagente es el que se dejó llevar por contenido del repo.
 * No toca lo que ejecuta otra cosa después sobre ese árbol (`PROTECTED_DIRS`/`PROTECTED_FILES`).
 * Sin `bash_run` no deja procesos ni crea symlinks: lo protegido no cambia por otro camino.
 */
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  Action,
  type AgentDefinitionProps,
  type PipelineExecutionContext,
  type ToolInputSchema,
} from '@ia-flow/agent-engine'

type ActionEntry = NonNullable<AgentDefinitionProps['actions']>[number]
const actionOf = (entry: ActionEntry) => ('action' in entry ? entry.action : entry)

/**
 * Lo que un subagente nunca escribe, en cualquier nivel del worktree (sin distinguir mayúsculas):
 * lo que ejecuta otra cosa después sobre ese árbol. Un `claude` posterior (`.claude/`, `.mcp.json`,
 * `CLAUDE.md`, `AGENTS.md`); el CI con sus secretos cuando el padre publique (`.github/`,
 * `.gitlab-ci.yml`, `.circleci/`, `Jenkinsfile`); los hooks de git (`.husky/`,
 * `.pre-commit-config.yaml`, `.gitmodules`); lo que corre el gestor de paquetes (`.npmrc`,
 * `.yarnrc(.yml)`, `bunfig.toml`, `.pnpmfile.cjs`); el editor y el contenedor de desarrollo
 * (`.vscode/`, `.devcontainer/`); `Makefile` y direnv (`.envrc`).
 *
 * Es una lista de EXCLUSIÓN y no es exhaustiva: los scripts de `package.json` y el código no se
 * protegen (un subagente que arregla tests los toca de verdad). La barrera de fondo es que el padre
 * revise el diff antes de publicar.
 */
export const PROTECTED_DIRS: ReadonlySet<string> = new Set([
  '.claude',
  '.github',
  '.husky',
  '.circleci',
  '.devcontainer',
  '.vscode',
])
export const PROTECTED_FILES: ReadonlySet<string> = new Set([
  '.mcp.json',
  '.envrc',
  'claude.md',
  'agents.md',
  '.gitlab-ci.yml',
  'jenkinsfile',
  '.pre-commit-config.yaml',
  '.gitmodules',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  'bunfig.toml',
  '.pnpmfile.cjs',
  'makefile',
])
const PROTECTED_LIST =
  'lo que ejecuta otra cosa después (.claude/, .github/ y otros CI, hooks de git, configs del gestor de paquetes, .vscode/, .devcontainer/, Makefile, CLAUDE.md, AGENTS.md…)'

/** Si `path` (relativo a `dir`) cae en algo protegido, también por un symlink. */
export async function protectedPath(dir: string, path: string): Promise<boolean> {
  const hits = (rel: string) =>
    rel.split(sep).some((segment) => {
      const name = segment.toLowerCase()
      return PROTECTED_DIRS.has(name) || PROTECTED_FILES.has(name)
    })
  const target = resolve(dir, path)
  if (hits(relative(dir, target))) return true
  // El tramo que existe, con sus symlinks resueltos: `ln -s .claude x` y después `x/settings.json`.
  let existing = target
  while (existing !== dirname(existing)) {
    try {
      const real = await realpath(existing)
      const base = await realpath(dir)
      const rel = relative(base, real)
      return !rel.startsWith('..') && !isAbsolute(rel) && hits(rel)
    } catch {
      existing = dirname(existing)
    }
  }
  return false
}

/** Una tool de disco del padre, corrida con la corrida del padre. */
class ParentWrite extends Action<ToolInputSchema, unknown> {
  readonly description: string
  readonly input: ToolInputSchema
  override readonly sideEffects = 'write' as const

  constructor(
    private readonly inner: Action,
    private readonly parentCtx: PipelineExecutionContext,
    private readonly dir: string,
    note: string,
  ) {
    super({ id: inner.id })
    this.input = inner.input
    this.description = `${inner.description} ${note}`
  }

  async execute(input: unknown, _ctx: PipelineExecutionContext): Promise<unknown> {
    const path = (input as { path?: unknown } | undefined)?.path
    if (typeof path === 'string' && (await protectedPath(this.dir, path))) {
      throw new Error(`${this.id}: un subagente no escribe ${PROTECTED_LIST}`)
    }
    return this.inner.execute(input as never, this.parentCtx)
  }
}

/** Las tools con las que escribe esta corrida: las del padre, atadas a su corrida y su worktree. */
export function parentWrites(
  writes: readonly ActionEntry[],
  parentCtx: PipelineExecutionContext,
  dir: string,
): ActionEntry[] {
  return writes.map((entry) => {
    const inner = actionOf(entry)
    const note = `Escribe en el worktree de la task; no ${PROTECTED_LIST}.`
    return new ParentWrite(inner, parentCtx, dir, note).allowWrite()
  })
}
