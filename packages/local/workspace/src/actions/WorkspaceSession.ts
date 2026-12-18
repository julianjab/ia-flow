import type { DomainEvent, PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { WorktreeNameSource } from '../layout.js'
import { type DependencyStatus, dependencyNotice } from '../nodeDeps.js'
import type { CloneableRepo, WorkspaceManager } from '../WorkspaceManager.js'

/** Qué checkout necesita una corrida. Lo arma la app desde su evento — este paquete no conoce la
 *  forma del payload. */
export interface WorkspaceTarget {
  /** La task: `id` + `issueNumber`/`title` deciden el nombre legible del worktree. */
  task: WorktreeNameSource
  /** El repo a clonar (una vez, persistente). */
  repo: CloneableRepo
  /** La branch a checkoutear. Default `task/<id>` (`branchNameFor`). */
  branch?: string
}

export type WorkspaceTargetResolver = (ctx: PipelineExecutionContext) => WorkspaceTarget

export interface PreparedWorkspace {
  target: WorkspaceTarget
  /** El worktree, listo para las tools de disco. */
  path: string
  /** La branch que el manager terminó usando. */
  branch: string
  /** El clone del que cuelga el worktree. */
  repoBasePath: string
  /** Cómo quedó su `node_modules` (`not-node` si no es un repo de Node). */
  dependencies: DependencyStatus
}

/**
 * El checkout de CADA corrida (y de cada carril de un grupo `parallel`), a demanda: la primera tool de disco que el agente llama en una
 * corrida clona (si hace falta) y crea o reusa el worktree con el `WorkspaceManager`; el resto de
 * sus llamadas en esa corrida reusan el mismo resultado (la clave es el evento que la disparó).
 * Un agente que nunca toca disco no paga ni el fetch.
 *
 * No toma el lock por task del manager: el engine no tiene un "fin de corrida" donde soltarlo.
 * Lo que sí queda serializado es git sobre el mismo clone (el lock por repo del manager); que
 * dos corridas de la MISMA task no se pisen es trabajo del que despacha (p. ej. una cola por
 * task).
 */
export class WorkspaceSession {
  /** Por evento y, dentro de él, por carril (`ctx.lane`; `''` = sin carril). Los miembros de un
   *  grupo `parallel` comparten el evento: sin el carril se llevarían el mismo worktree. */
  private readonly byEvent = new WeakMap<DomainEvent, Map<string, Promise<PreparedWorkspace>>>()
  /** Los workspaces cuyo aviso de dependencias ya leyó el agente: se dice una vez por corrida. */
  private readonly noticed = new WeakSet<PreparedWorkspace>()
  /** La cola de escrituras de cada worktree (`withWriteLock`): una a la vez. */
  private readonly writes = new Map<string, Promise<unknown>>()
  /** El subagente que escribe en cada worktree ahora (`claimWriter`): uno a la vez. */
  private readonly writers = new Set<string>()
  /** Lo que se re-verifica antes de usar o publicar un worktree (`guard`). */
  private readonly guards = new Map<string, () => Promise<void>>()

  constructor(
    readonly manager: WorkspaceManager,
    private readonly resolveTarget: WorkspaceTargetResolver,
  ) {}

  prepare(ctx: PipelineExecutionContext): Promise<PreparedWorkspace> {
    let lanes = this.byEvent.get(ctx.event)
    if (!lanes) {
      lanes = new Map()
      this.byEvent.set(ctx.event, lanes)
    }
    const lane = ctx.lane ?? ''
    let prepared = lanes.get(lane)
    if (!prepared) {
      prepared = this.create(ctx)
      lanes.set(lane, prepared)
      // Un fallo no queda cacheado: la próxima tool de la corrida lo reintenta.
      const cache = lanes
      prepared.catch(() => cache.delete(lane))
    }
    return prepared
  }

  /** El workspace que esta corrida (y este carril) ya preparó, si alguna tool lo pidió. */
  prepared(ctx: PipelineExecutionContext): Promise<PreparedWorkspace> | undefined {
    return this.byEvent.get(ctx.event)?.get(ctx.lane ?? '')
  }

  async dirFor(ctx: PipelineExecutionContext): Promise<string> {
    return (await this.prepare(ctx)).path
  }

  /**
   * Una escritura en el worktree (`fs_write`, `fs_edit`, `bash_run`). Sin un subagente escritor
   * (`claimWriter`), corre en el acto, como siempre. Con uno, espera a las que ya están corriendo en
   * ese worktree (del agente o del subagente, aunque el modelo las pida en paralelo): no se pisan.
   * Se suelta siempre, falle o no.
   */
  withWriteLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    const before = this.writers.has(dir) ? (this.writes.get(dir) ?? Promise.resolve()) : undefined
    const run = before ? before.then(fn, fn) : fn()
    // Todas las que siguen en vuelo, para que una que llega con el escritor activo las espere.
    const tail = Promise.allSettled([this.writes.get(dir), run]).then(() => undefined)
    this.writes.set(dir, tail)
    void tail.then(() => {
      if (this.writes.get(dir) === tail) this.writes.delete(dir)
    })
    return run
  }

  /**
   * Lo que se vuelve a verificar en un worktree antes de que lo use otra corrida (`create`: un CLI,
   * otro agente) o antes de publicarlo (`publish_branch`): lo registra quien dejó escribir ahí a
   * un subagente (`.claude/`, `.mcp.json`…, que un proceso de fondo podría tocar después). Uno por
   * worktree; mientras viva el proceso.
   */
  guard(dir: string, check: () => Promise<void>): void {
    this.guards.set(dir, check)
  }

  /** Corre la verificación de `dir`, si hay. Tira si no pudo: no se usa ni se publica el árbol. */
  async verify(dir: string): Promise<void> {
    await this.guards.get(dir)?.()
  }

  /**
   * Toma el worktree para un subagente que escribe: uno a la vez, sin cola. Devuelve cómo soltarlo,
   * o `undefined` si otro lo tiene. No toma `withWriteLock` (lo toma cada tool): así no hay ciclo
   * entre el subagente que espera una tool y la tool del padre que espera al subagente.
   */
  claimWriter(dir: string): (() => void) | undefined {
    if (this.writers.has(dir)) return undefined
    this.writers.add(dir)
    let released = false
    return () => {
      if (released) return
      released = true
      this.writers.delete(dir)
    }
  }

  /**
   * Lo que el agente tiene que saber de las dependencias de su worktree (copiadas de otro
   * checkout, o que no hay y que instalar puede no terminar), la PRIMERA vez que se pide en la
   * corrida; después, nada. `undefined` también si la corrida todavía no armó su workspace.
   */
  async takeNotice(ctx: PipelineExecutionContext): Promise<string | undefined> {
    const pending = this.prepared(ctx)
    const prepared = pending ? await pending.catch(() => undefined) : undefined
    if (!prepared || this.noticed.has(prepared)) return undefined
    this.noticed.add(prepared)
    return dependencyNotice(prepared.dependencies)
  }

  private async create(ctx: PipelineExecutionContext): Promise<PreparedWorkspace> {
    const target = this.resolveTarget(ctx)
    const repoBasePath = await this.manager.ensureLocalClone(target.repo)
    // `runId`: el autosalvage de la próxima corrida dice de cuál vienen los cambios que dejó ésta.
    const opts = {
      branch: target.branch,
      ...(ctx.execution ? { runId: ctx.execution.id } : {}),
    }
    // Un miembro de un grupo `parallel` trabaja en su propio worktree (de lectura): ver
    // `WorkspaceManager.getOrCreateLaneWorktree`.
    const { path, branch, dependencies } = ctx.lane
      ? await this.manager.getOrCreateLaneWorktree(target.task, repoBasePath, ctx.lane, opts)
      : await this.manager.getOrCreateWorktree(target.task, repoBasePath, opts)
    // Una corrida nueva sobre un worktree donde escribió un subagente: antes de usarlo, lo protegido.
    await this.verify(path)
    return { target, path, branch, repoBasePath, dependencies }
  }
}
