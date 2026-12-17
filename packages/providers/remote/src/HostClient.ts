import { createLogger, withRemoteTraceContext, withSpan } from '@ia-flow/telemetry'
import {
  type AcceptRow,
  type HostStats,
  type HostTask,
  PollResponse,
  PROTOCOL_PREFIX,
  type RunResult,
  SubscribeResponse,
} from './protocol.js'

/** Lo que hace el host con una tarea: la corre con su provider y devuelve lo que dio. Si `signal`
 *  se aborta, el runner ya la dio por terminada (venció, se perdió): se corta, y lo que devuelva
 *  no se manda. */
export type TaskRunner = (
  task: HostTask,
  /** `mcpAuth`: con qué se presenta este host ante el proxy de MCP de la corrida (su sesión con el
   *  runner, que sólo él tiene); sin identidad, nada. */
  runner: { base: string; mcpAuth?: () => string },
  signal: AbortSignal,
) => Promise<RunResult>

/** El `reason` del abort cuando el runner cerró la corrida (vencida o perdida de su lado). */
export const CLOSED_BY_RUNNER = 'el runner cerró la corrida'

export interface HostClientOptions {
  /** La base del runner (`https://ia-flow.example.com`), sin `/v1`. */
  runnerUrl: string
  /** El bearer de hosts del runner, o (con `authScheme: 'GitHub'`) el token de GitHub de quien
   *  presta la máquina: el runner lo verifica y le amarra el nombre a su login. */
  token: string
  /** Default: `Bearer` (el token compartido de hosts). */
  authScheme?: 'Bearer' | 'GitHub'
  /** El tipo de su provider (`SubscribeRequest.providerType`). */
  providerType?: string
  name: string
  maxConcurrent: number
  accepts: AcceptRow[]
  run: TaskRunner
  fetchImpl?: typeof fetch
  /** Cuánto espera antes de reintentar con el runner caído. Default: 5 s. */
  retryMs?: number
  /** Sus recursos (memoria, disco, worktrees…), para que el runner los muestre: se mandan al
   *  suscribirse y cada `statsEveryMs`. Sin esto, no se mandan. */
  stats?: () => HostStats | Promise<HostStats>
  /** Default: 30 s. */
  statsEveryMs?: number
}

/**
 * Del lado del host: se suscribe al runner y le pide tareas por long-poll — todas las conexiones
 * salen de acá, así que el host no necesita URL pública. Cada tarea la corre `run` (el runner-v2
 * la corre con el provider de su runner.yaml) y su resultado vuelve al runner. Las corridas que el
 * runner cierra le llegan en el poll y se cortan. Si el runner no lo conoce más (se reinició), se
 * vuelve a suscribir solo.
 */
export class HostClient {
  readonly log = createLogger('provider-remote.host')
  private readonly base: string
  private readonly fetchImpl: typeof fetch
  private readonly active = new Map<string, AbortController>()
  private session: string | undefined
  private stopped = false
  private loop: Promise<void> | undefined
  private statsTimer: ReturnType<typeof setInterval> | undefined
  /** Un runner anterior a `/stats` contesta 404: se avisa una vez y se deja de insistir. */
  private statsUnsupported = false
  /** Un runner anterior a `providerType`: se supo una vez y no se vuelve a intentar mientras viva
   *  este proceso. Si el runner se actualiza, el host recién manda su tipo al reiniciarse. */
  private untypedRunner = false

  constructor(private readonly options: HostClientOptions) {
    this.base = options.runnerUrl.replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  /** Las corridas en curso acá. */
  get running(): string[] {
    return [...this.active.keys()]
  }

  start(): void {
    this.loop ??= this.run()
    if (this.options.stats && !this.statsTimer) {
      this.statsTimer = setInterval(
        () => void this.sendStats(),
        this.options.statsEveryMs ?? 30_000,
      )
      this.statsTimer.unref?.()
    }
  }

  /** Deja de pedir tareas y corta las corridas en curso. */
  async stop(): Promise<void> {
    this.stopped = true
    clearInterval(this.statsTimer)
    for (const controller of this.active.values()) controller.abort('el host se apaga')
    await this.loop?.catch(() => {})
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        this.session ??= await this.subscribe()
        const reply = await this.poll(this.session)
        if (reply === 'unknown') {
          this.log.warn('el runner no reconoce la sesión: vuelvo a suscribirme')
          this.session = undefined
          continue
        }
        for (const runId of reply.closed) this.active.get(runId)?.abort(CLOSED_BY_RUNNER)
        for (const task of reply.tasks) this.take(task)
      } catch (error) {
        if (this.stopped) return
        this.log.warn(`runner ${this.base} inalcanzable: ${(error as Error).message}`)
        await delay(this.options.retryMs ?? 5_000)
      }
    }
  }

  private async subscribe(): Promise<string> {
    const request = {
      name: this.options.name,
      maxConcurrent: this.options.maxConcurrent,
      accepts: this.options.accepts,
    }
    const typed = this.options.providerType && !this.untypedRunner
    let res = await this.post(
      '/hosts/subscribe',
      typed ? { ...request, providerType: this.options.providerType } : request,
    )
    // Un runner anterior no conoce `providerType`: una vez, y sólo si el 400 es por esa clave, se
    // suscribe sin él. Sigue siendo el mismo host, con los mismos `accepts` y su provider: el runner
    // sólo deja de ofrecerle las entradas con `type` (las sin `type` le llegan como siempre).
    if (typed && res.status === 400) {
      const detail = await res.text()
      if (!detail.includes('providerType')) {
        throw new Error(`suscripción rechazada: HTTP 400 ${detail}`)
      }
      this.untypedRunner = true
      this.log.warn(
        `el runner no conoce providerType: me suscribo sin tipo (sólo recibo entradas sin \`type\`)`,
      )
      res = await this.post('/hosts/subscribe', request)
    }
    if (!res.ok) throw new Error(`suscripción rechazada: HTTP ${res.status} ${await res.text()}`)
    const { session, provider, leaseMs } = SubscribeResponse.parse(await res.json())
    this.log.info(`suscrito a ${this.base} como ${provider} (lease ${leaseMs} ms)`)
    void this.sendStats(session)
    return session
  }

  /** Nunca tira: los recursos son para mirar, no frenan el trabajo. */
  private async sendStats(session = this.session): Promise<void> {
    const stats = this.options.stats
    if (!stats || !session || this.statsUnsupported || this.stopped) return
    try {
      const res = await this.post(`/hosts/${encodeURIComponent(session)}/stats`, await stats())
      // 404 con la sesión vigente: el runner no conoce la ruta (es anterior). Con una sesión vieja,
      // el poll ya se vuelve a suscribir y la próxima vuelta va con la nueva.
      if (
        res.status === 404 &&
        session === this.session &&
        (await res.text()).includes('ruta desconocida')
      ) {
        this.statsUnsupported = true
        this.log.info('el runner no recibe los recursos del host (es anterior a /stats)')
      }
    } catch (error) {
      this.log.debug(`recursos del host: ${(error as Error).message}`)
    }
  }

  private async poll(session: string): Promise<PollResponse | 'unknown'> {
    const res = await this.post(`/hosts/${encodeURIComponent(session)}/poll`, {
      running: this.running,
    })
    if (res.status === 404) return 'unknown'
    if (!res.ok) throw new Error(`poll: HTTP ${res.status} ${await res.text()}`)
    return PollResponse.parse(await res.json())
  }

  private take(task: HostTask): void {
    if (this.active.has(task.runId)) return
    const controller = new AbortController()
    this.active.set(task.runId, controller)
    // Todo lo de la corrida cuelga del span del agente en el runner, con sus atributos: los logs y
    // spans del host se ven en la misma traza y en la misma ejecución que los del runner.
    void withRemoteTraceContext(task.trace, async () => {
      this.log.info(`${task.agentId}: corrida ${task.runId}`)
      let result: RunResult
      try {
        result = await withSpan(
          `host.run ${task.agentId}`,
          { 'ia.host.name': this.options.name, 'ia.host.run_id': task.runId },
          () => this.options.run(task, this.runnerInfo(), controller.signal),
        )
      } catch (error) {
        result = { status: 'failed', message: (error as Error).message }
      } finally {
        this.active.delete(task.runId)
      }
      // Cortada por el runner: ya la dio por terminada.
      if (!controller.signal.aborted) await this.finish(task, result)
    })
  }

  private async finish(task: HostTask, result: RunResult): Promise<void> {
    try {
      const res = await this.fetchImpl(`${this.base}${task.endpoints.result}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(result),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      this.log.warn(`no pude devolver la corrida ${task.runId}: ${(error as Error).message}`)
    }
  }

  /** Ante el proxy de MCP el host se presenta con su sesión, no con su token de GitHub: el token no
   *  llega a la config de MCP del agente, y la sesión cambia en cada suscripción. */
  private runnerInfo(): { base: string; mcpAuth?: () => string } {
    if (this.options.authScheme !== 'GitHub') return { base: this.base }
    return { base: this.base, mcpAuth: () => this.session ?? '' }
  }

  private post(path: string, body: unknown): Promise<Response> {
    return this.fetchImpl(`${this.base}${PROTOCOL_PREFIX}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `${this.options.authScheme ?? 'Bearer'} ${this.options.token}`,
      },
      body: JSON.stringify(body),
    })
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
