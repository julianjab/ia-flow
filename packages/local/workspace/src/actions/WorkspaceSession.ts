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
  /** Lo que se re-verifica antes de usar o publicar un worktree (`guard`), por worktree. */
  private readonly guards = new Map<string, WorktreeGuard & { owner: DomainEvent; task: string }>()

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
    const { path } = await this.prepare(ctx)
    // Durante la corrida que lo registró, antes de cada uso: un proceso escapado pudo escribir
    // entre una tool y la siguiente (y la siguiente puede lanzar un CLI sobre el árbol).
    const guard = this.guards.get(path)
    if (guard && guard.owner === ctx.event) await guard.check()
    return path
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
   * Lo que se vuelve a verificar en un worktree donde escribió un subagente (lo protegido, que un
   * proceso escapado podría tocar después). Lo registra el subagente al terminar, para la corrida
   * del padre (`ctx`):
   * - en esa corrida, antes de cada `dirFor` y de `publish_branch` (`verify`);
   * - cada escritura del padre por sus tools lo actualiza (`refresh`, ver `noteWrite`): lo que el
   *   padre cambia a propósito no se toca;
   * - la próxima corrida de la task lo verifica una vez ANTES de sincronizar el worktree y lo
   *   descarta: lo que traiga origin después no se revierte.
   * `check` tira si encontró algo que nadie escribió a propósito (y lo deshace): no se usa ni se
   * publica el árbol en esa corrida.
   */
  guard(dir: string, ctx: PipelineExecutionContext, guard: WorktreeGuard): void {
    const task = this.resolveTarget(ctx).task.id
    this.guards.set(dir, { ...guard, owner: ctx.event, task })
  }

  /** Corre la verificación de `dir`, si hay. Tira si no pasó: no se publica el árbol. */
  async verify(dir: string): Promise<void> {
    await this.guards.get(dir)?.check()
  }

  /** El agente escribió en `dir` por sus tools (no un subagente): lo protegido que haya cambiado
   *  es suyo, y el guard toma lo de ahora como referencia. */
  async noteWrite(dir: string): Promise<void> {
    await this.guards.get(dir)?.refresh()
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
    // Una corrida nueva de una task donde escribió un subagente: lo protegido, una última vez
    // ANTES de sincronizar el worktree; después el guard se descarta (lo que traiga origin queda).
    for (const [dir, guard] of this.guards) {
      if (guard.task !== target.task.id || guard.owner === ctx.event) continue
      this.guards.delete(dir)
      await guard.check()
    }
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
    return { target, path, branch, repoBasePath, dependencies }
  }
}

/** Lo que registra quien dejó escribir a un subagente en un worktree (`WorkspaceSession.guard`). */
export interface WorktreeGuard {
  /** Compara lo protegido contra la referencia; si cambió, lo deshace y tira. */
  check(): Promise<void>
  /** Toma lo de ahora como referencia (lo escribió el agente a propósito). */
  refresh(): Promise<void>
}
