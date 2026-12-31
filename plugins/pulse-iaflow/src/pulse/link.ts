/**
 * La conexión de pulse-iaflowd con pulse-termd (`term.sock`, docs/protocol.md de pulse-term): se
 * declara del owner `iaflow`, escucha `ask_changed` (las respuestas de Julián) y `annotated` (por si
 * cambia la custodia), y ofrece las ops que usa el plugin. Si pulse-termd no corre o se reinicia,
 * reconecta solo; mientras tanto el plugin sigue con el runner y el diario. Nada del runner viaja por
 * aquí salvo lo que se muestra: nunca un token.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ControlClient } from '../control.js'
import { OWNER } from './asks.js'
import type { Pane } from './custodia.js'

export function termSocket(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.PULSE_TERM_SOCK ??
    join(homedir(), 'Library', 'Application Support', 'pulse-term', 'term.sock')
  )
}

export type AskEvent = {
  id: string
  key?: string
  owner?: string
  state: string
  meta?: Record<string, unknown>
  /** `ask_dismiss`: Julián la descartó, y desde dónde. */
  dismissed_by?: string
  answer?: { option?: number; text: string; note?: string; by?: string }
  /** `ask_deprecated`: lo que le falta declarar a la pregunta (sólo en la respuesta de `ask`). */
  deprecated?: string
  /** `ask_lane`: por dónde se contestó (`window`, `cli`, `phone`…). */
  answered?: { where?: string; option?: number; text?: string; at?: number }
}

export type LinkHandlers = {
  onAsk: (ask: AskEvent) => void
  onPanes: () => void
  onUp: () => void
}

/** Cuánto después de anotar un panel se descarta su `annotated` propio (llega tras la respuesta). */
const OWN_ANNOTATED_MS = 3000

export class PulseLink {
  /** Los `annotated` que esperamos de lo que anotamos (uno por anotación), por panel. */
  private readonly echoes = new Map<string, { at: number; n: number }>()
  private client: ControlClient | null = null
  private stopped = false
  private delay = 1000
  features: string[] = []

  constructor(
    private readonly socket: string,
    private readonly h: LinkHandlers,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  get up(): boolean {
    return this.client !== null
  }

  start(): void {
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    this.client?.close()
  }

  private async connect(): Promise<void> {
    while (!this.stopped) {
      try {
        const c = await ControlClient.connect(this.socket, 2000, 'pulse-termd')
        c.onEvent((e) => {
          if (e.event === 'ask_changed' && e.ask) this.h.onAsk(e.ask as AskEvent)
          // El eco de lo que anotamos nosotros no cambia qué paneles hay: reaccionar a él
          // re-sincronizaba en bucle (T288). Uno de `iaflow` que no es el nuestro (alguien marca
          // la custodia a mano) sí cuenta.
          else if (e.event === 'annotated' && this.isOwnEcho(e)) return
          else if (
            e.event === 'annotated' ||
            e.event === 'pane_closed' ||
            e.event === 'pane_opened'
          )
            this.h.onPanes()
        })
        c.onClose(() => {
          this.client = null
          if (!this.stopped) {
            this.log('pulse-termd cerró la conexión; reconecto')
            setTimeout(() => void this.connect(), this.delay)
          }
        })
        const status = await c.request('status')
        this.features = Array.isArray(status?.features) ? status.features : []
        await c.request('subscribe', {
          owner: OWNER,
          events: ['ask_changed', 'annotated', 'pane_closed', 'pane_opened'],
        })
        this.client = c
        this.delay = 1000
        this.log(`conectado a pulse-termd (${this.features.length} features)`)
        this.h.onUp()
        return
      } catch (err) {
        this.log(
          `pulse-termd no contesta (${(err as Error).message}); reintento en ${this.delay / 1000} s`,
        )
        await new Promise((r) => setTimeout(r, this.delay))
        this.delay = Math.min(30_000, this.delay * 2)
      }
    }
  }

  private async req(op: string, params: Record<string, unknown> = {}): Promise<any> {
    if (!this.client)
      throw Object.assign(new Error('pulse-termd no está conectado'), { code: 'down' })
    return this.client.request(op, params)
  }

  async panes(): Promise<Pane[]> {
    const r = await this.req('list')
    return Array.isArray(r?.panes) ? r.panes : []
  }

  async asks(): Promise<AskEvent[]> {
    const r = await this.req('asks')
    return Array.isArray(r?.asks) ? r.asks : []
  }

  ask(req: Record<string, unknown>): Promise<AskEvent> {
    return this.req('ask', req)
  }

  unask(id: string): Promise<unknown> {
    return this.req('unask', { ask: id })
  }

  private isOwnEcho(e: { owner?: unknown; pane?: unknown }): boolean {
    const echo = typeof e.pane === 'string' ? this.echoes.get(e.pane) : undefined
    if (e.owner !== OWNER || !echo || Date.now() - echo.at >= OWN_ANNOTATED_MS || echo.n <= 0)
      return false
    echo.n--
    return true
  }

  annotate(pane: string, meta: Record<string, unknown>): Promise<unknown> {
    this.echoes.set(pane, { at: Date.now(), n: (this.echoes.get(pane)?.n ?? 0) + 1 })
    return this.req('annotate', { pane, owner: OWNER, meta })
  }

  notice(n: {
    title: string
    tone?: string
    link?: string
    key?: string
    detail?: string
    quiet?: boolean
  }) {
    return this.req('notice', { owner: OWNER, ...n })
  }
}
