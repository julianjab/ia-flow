/**
 * Lo que escribe un subagente con `allowWrite`: las tools de disco del PADRE (`fs_write`,
 * `fs_edit`, `bash_run`), sus mismas instancias, corridas con la corrida del padre. Así escriben en
 * el worktree que el padre ya preparó (no se vuelve a sincronizar), con la policy, el env y las
 * credenciales del padre (nunca las del agente referido), y de a una por worktree con las del
 * padre (`WorkspaceSession.withWriteLock`).
 *
 * Dos guardas, aunque el padre pueda: el subagente es el que se dejó llevar por contenido del
 * repo. `fs_write`/`fs_edit` no tocan `.claude/` ni `.mcp.json` (los ejecutaría un `claude`
 * posterior sobre ese árbol); lo que `bash_run` cambie ahí se deshace al terminar
 * (`ProtectedRestore`).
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

/** Lo que un subagente nunca escribe, en cualquier nivel del worktree. */
export const PROTECTED_PATHS = ['.claude', '.mcp.json'] as const

/** Si `path` (relativo a `dir`) cae en `.claude/` o es un `.mcp.json`, también por un symlink. */
export async function protectedPath(dir: string, path: string): Promise<boolean> {
  const hits = (rel: string) =>
    rel.split(sep).some((segment) => PROTECTED_PATHS.includes(segment.toLowerCase() as never))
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
    if (
      this.id !== 'bash_run' &&
      typeof path === 'string' &&
      (await protectedPath(this.dir, path))
    ) {
      throw new Error(`${this.id}: un subagente no escribe en .claude/ ni en .mcp.json`)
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
    const note =
      inner.id === 'bash_run'
        ? 'Corre con el env, la policy y las credenciales del agente que te llamó, en el worktree de la task.'
        : 'Escribe en el worktree de la task, fuera de .claude/ y .mcp.json.'
    return new ParentWrite(inner, parentCtx, dir, note).allowWrite()
  })
}

/** Lo que hay en una ruta protegida: un archivo (su contenido) o un symlink (su destino). */
export interface ProtectedEntry {
  kind: 'file' | 'link'
  data: Buffer | string
}

/** Lo que había en `.claude/` y en los `.mcp.json` antes de correr. */
export interface ProtectedSnapshot {
  entries: Map<string, ProtectedEntry>
}

/** Deshace lo que un subagente con `bash_run` dejó en `.claude/` o en un `.mcp.json`: `capture`
 *  antes, `restore` después. `restore` devuelve qué rutas tocó (vacío si nada). */
export interface ProtectedRestore {
  capture(dir: string): Promise<ProtectedSnapshot>
  restore(dir: string, before: ProtectedSnapshot): Promise<string[]>
}
