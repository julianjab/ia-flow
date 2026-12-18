import {
  Action,
  type PipelineExecutionContext,
  type SchemaTool,
  type SideEffects,
  type ToolInputSchema,
} from '@ia-flow/agent-engine'
import { capabilityFocuser, FsReadTool, FsToolRegistry } from '@ia-flow/fs-tools'
import {
  type BashPolicy,
  BashRunTool,
  memoryNote,
  passEnvRisk,
  timeoutNote,
} from '@ia-flow/shell-tools'
import { gitReadActions } from './GitReadAction.js'
import type { WorkspaceSession } from './WorkspaceSession.js'

/**
 * Una tool de disco (`fs_*`, `bash_run`) como `Action` sobre el worktree de la corrida.
 *
 * Las tools de `fs-tools`/`shell-tools` fijan su directorio al construirse y su `handler` no ve
 * el evento; una Action sí (`execute(input, ctx)`). Cada llamada pide el worktree de SU corrida
 * a la `WorkspaceSession` y delega en la tool real construida sobre ese directorio (y sobre las
 * capacidades de la corrida: el `focus` de `fs_read`). El modelo ve
 * el mismo nombre y el mismo schema que la tool original.
 */
export class WorkspaceToolAction<S extends ToolInputSchema> extends Action<S, string> {
  readonly description: string
  readonly input: S
  override readonly sideEffects: SideEffects
  override readonly workspace = true

  constructor(
    private readonly session: WorkspaceSession,
    template: SchemaTool<S>,
    private readonly build: (dir: string, ctx: PipelineExecutionContext) => SchemaTool<S>,
    sideEffects: SideEffects,
    description?: string,
  ) {
    super({ id: template.name })
    this.input = template.input
    this.description = description ?? template.description
    this.sideEffects = sideEffects
  }

  async execute(input: unknown, ctx: PipelineExecutionContext): Promise<string> {
    const dir = await this.session.dirFor(ctx)
    const run = () => Promise.resolve(this.build(dir, ctx).handler(input))
    // Las que escriben, de a una por worktree (las del agente y las de su subagente).
    const writes = this.sideEffects === 'write' && typeof this.session.withWriteLock === 'function'
    const out = writes ? await this.session.withWriteLock(dir, run) : await run()
    // Una escritura del propio agente (no de un subagente): lo que cambió es a propósito.
    if (writes && !reapsBackground(ctx) && typeof this.session.noteWrite === 'function') {
      await this.session.noteWrite(dir)
    }
    // La primera tool de disco de la corrida arma el worktree: ahí se entera de sus dependencias.
    const notice = await this.session.takeNotice(ctx)
    return notice ? `${notice}\n\n${out}` : out
  }
}

/** Por qué un nombre no puede ir en `passEnv` de `bash_run` (ver `@ia-flow/shell-tools`): quien
 *  valida las options del YAML lo pide acá, sin depender del paquete de shell. */
export { passEnvRisk }

const READ_ONLY = new Set(['fs_read', 'fs_list', 'fs_grep'])

/** Las tools de disco que sólo leen. */
export const READ_ONLY_WORKSPACE_TOOLS: ReadonlySet<string> = READ_ONLY

/** Los nombres de tool que `workspaceAction` sabe construir. */
export const WORKSPACE_TOOLS: ReadonlySet<string> = new Set([
  ...READ_ONLY,
  'fs_write',
  'fs_edit',
  'bash_run',
])

/** Marca de una corrida cuyo `bash_run` no deja nada de fondo (`reapOnExit`): la de un subagente
 *  que escribe con las tools de su padre (`withReapedBackground`). */
const REAP_BACKGROUND = Symbol('ia-flow.reapBackground')

/** La corrida `ctx`, marcada para que sus `bash_run` maten lo que dejen de fondo al terminar. Es
 *  la misma corrida (mismo evento: mismo worktree), con la marca. */
export function withReapedBackground(ctx: PipelineExecutionContext): PipelineExecutionContext {
  return Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, { [REAP_BACKGROUND]: true })
}

const reapsBackground = (ctx?: PipelineExecutionContext) =>
  (ctx as unknown as Record<symbol, unknown> | undefined)?.[REAP_BACKGROUND] === true

export interface WorkspaceActionOptions {
  /** La credencial que `bash_run` le pasa a los `git` de red (ver `BashRunToolOptions`). Sin
   *  esto, el agente no puede publicar su branch: el worktree no tiene credenciales. Recibe la
   *  corrida del comando: quien la arma puede elegir la credencial por el repo de su task. */
  gitCredential?: (ctx?: PipelineExecutionContext) => Promise<string | undefined>
  /** Cuánto corre un comando de `bash_run` si el agente no pide otra cosa (default 60 s). */
  timeoutMs?: number
  /** Lo máximo que el agente puede pedir por comando. Sin esto no puede estirarlo. */
  maxTimeoutMs?: number
  /** Tope de memoria de cada comando de `bash_run` (ver `BashRunToolOptions`). Default 2 GiB. */
  maxMemoryBytes?: number
  /** Vars de `process.env` que los comandos de `bash_run` reciben además del env seguro (ver
   *  `BashRunToolOptions.passEnv`). */
  passEnv?: readonly string[]
}

/** La Action de `name` sobre el worktree de cada corrida. `policy` y `options` sólo aplican a
 *  `bash_run`. */
export function workspaceAction(
  name: string,
  session: WorkspaceSession,
  policy: BashPolicy = { deny: [] },
  options: WorkspaceActionOptions = {},
): WorkspaceToolAction<ToolInputSchema> {
  if (name === 'bash_run') {
    const { gitCredential, timeoutMs, maxTimeoutMs, maxMemoryBytes, passEnv } = options
    const limits = {
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(maxTimeoutMs !== undefined ? { maxTimeoutMs } : {}),
      ...(maxMemoryBytes !== undefined ? { maxMemoryBytes } : {}),
    }
    return new WorkspaceToolAction(
      session,
      new BashRunTool({ baseDir: '.', policy, passEnv, ...limits }),
      (dir, ctx) =>
        new BashRunTool({
          baseDir: dir,
          policy,
          ...(reapsBackground(ctx) ? { reapOnExit: true } : {}),
          ...(gitCredential ? { gitCredential: () => gitCredential(ctx) } : {}),
          passEnv,
          ...limits,
        }),
      'write',
      `Ejecuta un comando SIN shell (sin pipes, redirecciones ni expansión) en el worktree de la task — usa comillas para args con espacios. ${timeoutNote(limits)} ${memoryNote(limits)}`,
    ) as unknown as WorkspaceToolAction<ToolInputSchema>
  }
  if (!WORKSPACE_TOOLS.has(name)) throw new Error(`workspace: "${name}" no es una tool de disco`)
  // Las 5 fs_* extienden `SchemaTool` (`FsTool`); el registry las devuelve como `Tool` genérico.
  // `fs_read` se arma aparte: enfoca con la capacidad `fileFocus` de la corrida, si alguien la cumple.
  const fsTool = (dir: string, ctx?: PipelineExecutionContext) => {
    if (name === 'fs_read') {
      const focus = capabilityFocuser(ctx?.capabilities)
      return new FsReadTool(dir, focus ? { focus } : {}) as unknown as SchemaTool<ToolInputSchema>
    }
    return new FsToolRegistry(dir).get(name) as SchemaTool<ToolInputSchema>
  }
  return new WorkspaceToolAction(
    session,
    fsTool('.'),
    fsTool,
    READ_ONLY.has(name) ? 'none' : 'write',
  )
}

/**
 * Las tools de disco de SOLO lectura sobre un directorio fijo, sin sesión ni task: `fs_read`,
 * `fs_list`, `fs_grep` y las `git_*` (`GitReadAction`). Las de un agente que lee una copia de
 * `createSnapshot` o el worktree de una task. Contenidas en `dir` como todas.
 */
export function readOnlyActionsAt(dir: string): Action[] {
  const fixed = { dirFor: async () => dir, takeNotice: async () => undefined } as Pick<
    WorkspaceSession,
    'dirFor' | 'takeNotice'
  > as WorkspaceSession
  return [...[...READ_ONLY].map((name) => workspaceAction(name, fixed)), ...gitReadActions(fixed)]
}
