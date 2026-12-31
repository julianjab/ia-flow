/**
 * pulse-iaflowd: escucha `/api/stream` del runner, relee lo que cambió, guarda el diario y el cache,
 * publica los eventos `ia-flow.*` por `control.sock` y mantiene en pulse-termd las preguntas y los
 * indicadores de la custodia. Reconcilia entero al arrancar y al volver tras más de 10 minutos sin
 * runner; si no, relee sólo las cards que el stream nombra.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import type { Server, Socket } from 'node:net'
import { dirname } from 'node:path'

import { Counts } from '../bus/counts.js'
import { Cursors } from '../bus/cursors.js'
import type { Envelope } from '../bus/envelope.js'
import { parseFilter } from '../bus/filter.js'
import { Journal } from '../bus/journal.js'
import { Subscribers } from '../bus/subscribers.js'
import type { Config } from '../config.js'
import { serveControl, writeLine } from '../control.js'
import { Log } from '../log.js'
import type { Card } from '../model/cards.js'
import { diff, type FlowEvent } from '../model/events.js'
import { emptySnapshot, type Snapshot } from '../model/snapshot.js'
import type { Assistant } from '../pulse/assist.js'
import type { Pane } from '../pulse/custodia.js'
import { PulseLink } from '../pulse/link.js'
import type { Sessions } from '../pulse/sessions.js'
import { RunnerClient } from '../runner/client.js'
import { followStream } from '../runner/stream.js'
import {
  type Exec,
  githubToken,
  exec as realExec,
  runnerTokenFrom,
  SOURCE_TEXT,
} from '../runner/token.js'
import { complete } from '../view/complete.js'
import { runnerView, segmentQuery } from '../view/runner.js'
import { ClaimDirs } from './claim-dirs.js'
import { lockPath, takeLock } from './lock.js'
import { PrdCache } from './prdtext.js'
import { PrFactsCache } from './prfacts.js'
import { PulseSync } from './pulse-sync.js'
import { Reader } from './reader.js'

/** Tras esto sin runner, al volver se relee todo. */
export const AWAY_MS = 10 * 60_000
/** Cuánto se espera antes de declarar el runner caído (un corte corto no avisa). */
export const DOWN_GRACE_MS = 30_000
/** Sin un ping en esto, «lento» (el runner manda uno cada 25 s). */
export const SLOW_MS = 60_000

export type DaemonOptions = {
  cfg: Config
  socket: string
  /** `null`: sin archivos (los tests). */
  files: {
    journal: string
    cache: string
    cursors: string
    asks: string
    log: string
    /** La cuenta por día de `seen` (opcional: sin ella, sólo en memoria). */
    counts?: string
    /** Los checkouts de cada repo para «⤓ Aquí» (opcional: sin ella, sólo en memoria). */
    dirs?: string
  } | null
  /** `null`: sin pulse-termd. */
  termSocket: string | null
  /** El asistente de las preguntas (`assistant.ts`); sin él (los tests), lo escrito queda guardado. */
  assist?: Assistant
  fetchImpl?: typeof fetch
  exec?: Exec
  env?: NodeJS.ProcessEnv
  /** El archivo del token (por omisión `~/.config/ia-flow/token`; los tests usan otro). */
  tokenFile?: string
  /** Para los tests: tiempos más cortos. */
  timing?: { downGraceMs?: number; slowMs?: number; tickMs?: number; debounceMs?: number }
}

export class Daemon {
  readonly log: Log
  readonly journal: Journal
  readonly cursors: Cursors
  readonly counts: Counts
  readonly subs = new Subscribers()
  readonly client: RunnerClient
  readonly reader: Reader
  readonly link: PulseLink | null
  readonly sync: PulseSync | null
  /** La carpeta de cada repo para «⤓ Aquí» (T685). */
  readonly dirs: ClaimDirs
  /** Los paneles de pulse-termd de la última vuelta de `PulseSync`, para `session:` (T708). */
  panes: Pane[] = []
  snap: Snapshot
  private seq = 0
  private server: Server | null = null
  /** Las conexiones abiertas: `stop()` las corta, si no `server.close()` espera a que se vayan solas. */
  private conns = new Set<Socket>()
  /** El inodo del socket que creó éste: al parar sólo borra el suyo. */
  private sockIno: number | null = null
  private releaseLock: (() => void) | null = null
  private stopping: Promise<void> | null = null
  private stream: { stop: () => void; restart: () => void } | null = null
  private token: Promise<string> | null = null
  private timers: ReturnType<typeof setInterval>[] = []
  private failingSince: number | null = null
  private lastBeat = 0
  private running: Promise<void> | null = null
  private pending: { refs: Set<string> | 'all' } | null = null
  private debounce: ReturnType<typeof setTimeout> | null = null
  private readonly exec: Exec
  private readonly t: Required<NonNullable<DaemonOptions['timing']>>

  constructor(private readonly opts: DaemonOptions) {
    const f = opts.files
    this.log = new Log(f?.log ?? null)
    this.journal = new Journal(f?.journal ?? null, opts.cfg.journal_hours)
    this.cursors = new Cursors(f?.cursors ?? null)
    this.counts = new Counts(f?.counts ?? null)
    this.dirs = new ClaimDirs(f?.dirs ?? null, opts.env)
    this.exec = opts.exec ?? realExec
    this.t = {
      downGraceMs: opts.timing?.downGraceMs ?? DOWN_GRACE_MS,
      slowMs: opts.timing?.slowMs ?? SLOW_MS,
      tickMs: opts.timing?.tickMs ?? 15_000,
      debounceMs: opts.timing?.debounceMs ?? 800,
    }
    // el token se lee una vez y queda en memoria (no se corre `security` por pedido); un rechazo
    // del runner lo olvida para releerlo
    const token = () => {
      this.token ??= runnerTokenFrom({ env: opts.env, file: opts.tokenFile, run: this.exec })
        .then(({ token, source }) => {
          // de dónde salió, nunca el valor: un token viejo de otra fuente da 401 (pulse-term T686)
          this.log.write(`credencial del runner desde ${SOURCE_TEXT[source]}`)
          return token
        })
        .catch((e) => {
          this.token = null
          throw e
        })
      return this.token
    }
    this.client = new RunnerClient({
      url: opts.cfg.runner_url,
      token,
      fetchImpl: opts.fetchImpl,
      onUnauthorized: () => {
        this.token = null
      },
    })
    this.reader = new Reader(this.client, opts.cfg, (m) => this.log.write(m))
    this.snap = this.loadCache() ?? emptySnapshot(opts.cfg.runner_url)
    this.snap.runner = {
      url: opts.cfg.runner_url,
      live: false,
      slow: false,
      version: this.snap.runner.version,
    }
    this.reader.seed(this.snap)
    const prFacts = new PrFactsCache(
      this.exec,
      (ref) => this.snap.cards.find((c) => c.ref === ref)?.pr?.number,
      String(opts.cfg.review_bots)
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean),
    )
    const prds = new PrdCache(this.exec)
    this.link = opts.termSocket
      ? new PulseLink(
          opts.termSocket,
          {
            onAsk: (a) => void this.sync?.onAsk(a),
            onPanes: () => this.schedulePulse(),
            onUp: () => void this.sync?.recover().then(() => this.sync?.sync(this.snap)),
          },
          (m) => this.log.write(m),
        )
      : null
    this.sync = this.link
      ? new PulseSync(this.link, {
          asksPath: f?.asks ?? null,
          enabled: () => opts.cfg.asks,
          group: () => opts.cfg.custodia_group,
          runAction: (ref, action, comment) => this.runAction(ref, action, comment),
          assist: opts.assist,
          reruns: {
            detail: (ref) => this.reader.details.get(ref),
            read: (ref) => this.client.task(ref),
            ingress: () => this.client.ingress(),
          },
          prFacts: (ref, fresh) => prFacts.get(ref, Date.now(), fresh),
          prd: (ref, since) => prds.get(ref, Date.now(), since === undefined, since),
          afterAction: () => this.schedule('all'),
          log: (m) => this.log.write(m),
          holds: (holds) => {
            this.snap.holds = holds
            this.saveCache()
          },
          panes: (panes) => {
            this.dirs.update(panes)
            this.panes = panes
          },
        })
      : null
  }

  async start(): Promise<void> {
    this.journal.load()
    this.seq = Math.max(this.journal.last, this.cursors.max)
    mkdirSync(dirname(this.opts.socket), { recursive: true, mode: 0o700 })
    this.releaseLock = takeLock(lockPath(this.opts.socket))
    try {
      await this.listen()
    } catch (e) {
      this.releaseLock()
      this.releaseLock = null
      throw e
    }
    this.link?.start()
    this.stream = followStream(
      {
        url: this.opts.cfg.runner_url,
        headers: () => this.client.headers(),
        fetchImpl: this.opts.fetchImpl,
        idleMs: this.t.slowMs * 1.5,
      },
      {
        onOpen: () => this.onOpen(),
        onDown: (reason) => this.onDown(reason),
        onRejected: (reason) => this.onRejected(reason),
        onBeat: () => this.onBeat(),
        onEvent: (e) => {
          if (e.type === 'inbox') this.schedule(new Set(e.refs))
        },
      },
    )
    this.timers.push(setInterval(() => this.tick(), this.t.tickMs))
    this.timers.push(setInterval(() => this.schedule('all'), 5 * 60_000))
    this.log.write(`pulse-iaflowd en ${this.opts.socket} contra ${this.opts.cfg.runner_url}`)
    await this.refresh('all')
  }

  /** Para todo y suelta el socket y el lock. Corta las conexiones que siguen abiertas (un suscriptor no se va solo). */
  stop(): Promise<void> {
    this.stopping ??= this.halt()
    return this.stopping
  }

  private async halt(): Promise<void> {
    this.stream?.stop()
    for (const t of this.timers) clearInterval(t)
    if (this.debounce) clearTimeout(this.debounce)
    this.link?.stop()
    this.sync?.stop()
    this.cursors.flush()
    this.counts.flush()
    const closed = new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()))
    for (const c of this.conns) c.destroy()
    await closed
    if (this.ownsSocket()) unlinkSync(this.opts.socket)
    this.releaseLock?.()
    this.releaseLock = null
  }

  private ownsSocket(): boolean {
    try {
      return this.sockIno !== null && statSync(this.opts.socket).ino === this.sockIno
    } catch {
      return false
    }
  }

  // ── el runner ────────────────────────────────────────────────────────────────────

  private onOpen(): void {
    const away = this.failingSince ? Date.now() - this.failingSince : 0
    const wasDown = !!this.snap.runner.down_since
    this.failingSince = null
    this.lastBeat = Date.now()
    this.snap.runner = {
      ...this.snap.runner,
      live: true,
      slow: false,
      down_since: undefined,
      error: undefined,
    }
    this.log.write(`stream abierto${away ? ` tras ${Math.round(away / 1000)} s` : ''}`)
    if (wasDown)
      this.publish([
        { type: 'ia-flow.runner.up', payload: { url: this.opts.cfg.runner_url, away_ms: away } },
      ])
    this.schedule(away > AWAY_MS || wasDown ? 'all' : new Set())
  }

  private onDown(reason: string): void {
    const now = Date.now()
    this.failingSince ??= now
    this.snap.runner = { ...this.snap.runner, live: false, error: reason.slice(0, 120) }
    this.log.write(`stream caído: ${reason}`)
    this.schedulePulse()
  }

  /** El runner rechazó el token: caído ya (sin esperar la gracia) y sin reintentar hasta `refresh`. */
  private onRejected(reason: string): void {
    this.token = null
    const now = Date.now()
    this.failingSince ??= now
    const wasDown = !!this.snap.runner.down_since
    this.snap.runner = {
      ...this.snap.runner,
      live: false,
      down_since: this.snap.runner.down_since ?? now,
      error: reason,
    }
    this.log.write(`stream: ${reason}`)
    if (!wasDown)
      this.publish([
        { type: 'ia-flow.runner.down', payload: { url: this.opts.cfg.runner_url, error: reason } },
      ])
    this.schedulePulse()
  }

  private onBeat(): void {
    this.lastBeat = Date.now()
    if (this.snap.runner.slow) {
      this.snap.runner = { ...this.snap.runner, slow: false }
      this.schedulePulse()
    }
  }

  private tick(): void {
    const now = Date.now()
    const r = this.snap.runner
    if (this.failingSince && !r.down_since && now - this.failingSince >= this.t.downGraceMs) {
      this.snap.runner = { ...r, down_since: this.failingSince }
      this.publish([
        {
          type: 'ia-flow.runner.down',
          payload: { url: this.opts.cfg.runner_url, error: r.error ?? null },
        },
      ])
      this.schedulePulse()
    } else if (r.live && !r.slow && now - this.lastBeat > this.t.slowMs) {
      this.snap.runner = { ...r, slow: true }
      this.schedulePulse()
    }
    this.journal.prune(now)
  }

  /** Junta los pedidos de relectura de una ráfaga en uno. */
  schedule(refs: Set<string> | 'all'): void {
    if (refs === 'all' || this.pending?.refs === 'all') this.pending = { refs: 'all' }
    else this.pending = { refs: new Set([...(this.pending?.refs ?? []), ...refs]) }
    if (this.debounce) return
    this.debounce = setTimeout(() => {
      this.debounce = null
      const p = this.pending
      this.pending = null
      if (p) void this.refresh(p.refs)
    }, this.t.debounceMs)
  }

  /** Una relectura (de a una: la que llega mientras corre espera). */
  async refresh(refs: Set<string> | 'all'): Promise<void> {
    while (this.running) await this.running
    this.running = this.doRefresh(refs).finally(() => {
      this.running = null
    })
    return this.running
  }

  private async doRefresh(refs: Set<string> | 'all'): Promise<void> {
    const before: Card[] | null = this.snap.at ? this.snap.cards : null
    try {
      const r = await this.reader.read(refs === 'all' ? undefined : [...refs])
      const now = Date.now()
      const events = diff(before, r.cards, { card_usd: this.opts.cfg.card_usd })
      this.snap = {
        ...this.snap,
        at: now,
        runner: { ...this.snap.runner, version: r.version, url: this.opts.cfg.runner_url },
        cards: r.cards,
        capacity: r.tasks.capacity,
        epics: Object.fromEntries(this.reader.epics),
        explains: Object.fromEntries(this.reader.explains),
      }
      this.publish(events)
      this.snap.done_today = this.doneToday(now)
      this.saveCache()
    } catch (err) {
      this.snap.runner = { ...this.snap.runner, error: (err as Error).message.slice(0, 120) }
      this.log.write(`relectura: ${(err as Error).message}`)
    }
    await this.sync?.sync(this.snap)
  }

  private schedulePulse(): void {
    void this.sync?.sync(this.snap)
  }

  private doneToday(now: number) {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    const seen = new Set<string>()
    return this.journal
      .ofType('ia-flow.card.done', start.getTime())
      .reverse()
      .filter((e) => e.ref && !seen.has(e.ref) && seen.add(e.ref))
      .map((e) => ({
        ref: e.ref as string,
        title: String(e.payload.title ?? e.ref),
        url: String(e.payload.url ?? ''),
        at: e.at,
        ...(typeof e.payload.pr === 'number' ? { pr: e.payload.pr } : {}),
      }))
  }

  /** Corre una acción firmada con el `gh` de Julián (las respuestas a las preguntas). */
  async runAction(ref: string, action: string, comment?: string) {
    const gh = await githubToken(this.exec)
    return this.client.action(ref, action, gh, comment ? { comment } : {})
  }

  // ── el bus ───────────────────────────────────────────────────────────────────────

  publish(events: FlowEvent[]): void {
    for (const e of events) {
      const env: Envelope = {
        seq: ++this.seq,
        source: 'ia-flow',
        at: Date.now(),
        kind: 'event',
        ...e,
      }
      this.journal.append(env)
      this.counts.add(env.type, env.at)
      const to = this.subs.deliver(env)
      this.log.write(
        `${env.type}${env.ref ? ` ${env.ref}` : ''} #${env.seq} → ${to.length ? to.join(', ') : 'nadie'}`,
      )
    }
  }

  private async listen(): Promise<void> {
    const path = this.opts.socket
    // con el lock tomado, un socket que quedó es de un daemon que ya no está
    if (existsSync(path)) unlinkSync(path)
    const owned = new Map<Socket, number[]>()
    this.server = serveControl(
      (req, conn) => this.handle(req, conn, owned),
      (conn) => {
        for (const id of owned.get(conn) ?? []) this.subs.remove(id)
        owned.delete(conn)
      },
    )
    this.server.on('connection', (c: Socket) => {
      this.conns.add(c)
      c.once('close', () => this.conns.delete(c))
    })
    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject)
      this.server?.listen(path, () => resolve())
    })
    chmodSync(path, 0o600)
    this.sockIno = statSync(path).ino
  }

  /** `subscribe`: el suscriptor, desde dónde (su cursor, un seq o lo de ahora) y lo del diario justo después. */
  private subscribe(req: Record<string, any>, conn: Socket, owned: Map<Socket, number[]>): unknown {
    const filter = parseFilter(req.filter)
    const s = this.subs.add(req.name, filter, (line) => writeLine(conn, line))
    owned.set(conn, [...(owned.get(conn) ?? []), s.id])
    const from =
      req.since === 'cursor' && s.named
        ? (this.cursors.get(s.name) ?? this.seq)
        : typeof req.since === 'number'
          ? req.since
          : this.seq
    const warnings: string[] = []
    const first = this.journal.first
    if (first !== null && from + 1 < first)
      warnings.push(`el diario ya no tiene lo de antes de #${first}`)
    const replay = this.journal.since(from)
    // la respuesta sale primero; lo del diario, justo después
    setTimeout(() => {
      for (const env of replay) this.subs.sendTo(s, env)
    }, 0)
    return {
      subscription: s.id,
      name: s.name,
      seq: this.seq,
      from,
      replayed: replay.length,
      warnings,
    }
  }

  private async handle(
    req: Record<string, any>,
    conn: Socket,
    owned: Map<Socket, number[]>,
  ): Promise<unknown> {
    switch (req.op) {
      case 'subscribe':
        return this.subscribe(req, conn, owned)
      case 'unsubscribe':
        this.subs.remove(Number(req.subscription))
        return {}
      case 'ack': {
        const s = this.subs.get(Number(req.subscription))
        if (!s?.named)
          throw Object.assign(new Error('sólo un suscriptor con nombre tiene cursor'), {
            code: 'bad_request',
          })
        return { cursor: this.cursors.advance(s.name, Number(req.seq)) }
      }
      case 'seen':
        // la cuenta de cada evento, para «Cuándo pasa» de Ajustes › Flujo (T608)
        return this.counts.seen(Number(req.hours) || 168)
      case 'view':
        return runnerView({
          snap: this.snap,
          // `query` (T647); `segment`, el de un manifiesto de antes
          query: typeof req.query === 'string' ? req.query : segmentQuery(req.segment),
          cfg: this.opts.cfg,
          now: Date.now(),
          width: Number(req.width) || undefined,
          dirs: this.dirs.resolve(this.snap.cards.map((c) => c.repo)),
          sessions: this.sessions(req.focus),
        })
      case 'complete':
        return complete(
          String(req.query ?? ''),
          Number(req.cursor) || 0,
          this.snap,
          this.opts.cfg,
          Date.now(),
          this.sessions(req.focus),
        )
      case 'refresh':
        this.token = null
        this.stream?.restart()
        await this.refresh('all')
        return { at: this.snap.at }
      case 'status':
        return this.status()
      case 'quit':
        // contesta antes de cortar las conexiones; si parar se traba, sale igual a los 3 s
        setTimeout(() => {
          setTimeout(() => process.exit(0), 3000).unref()
          void this.stop().then(() => process.exit(0))
        }, 10)
        return { pid: process.pid }
      default:
        throw Object.assign(new Error(`no hay una op ${req.op}`), { code: 'unknown_op' })
    }
  }

  /** Los paneles y el del foco (`focus`, el `PULSE_TERM_FOCUS` de quien pide la vista) para `session:`. */
  private sessions(focus: unknown): Sessions {
    return { panes: this.panes, ...(typeof focus === 'string' && focus ? { focus } : {}) }
  }

  status() {
    return {
      pid: process.pid,
      runner: this.snap.runner,
      at: this.snap.at,
      cards: this.snap.cards.length,
      seq: this.seq,
      journal: { size: this.journal.size, first: this.journal.first, last: this.journal.last },
      cursors: this.cursors.all(),
      subscribers: this.subs.info(),
      pulse: { up: this.link?.up ?? false, asks: this.sync?.info() ?? [] },
    }
  }

  // ── el cache ─────────────────────────────────────────────────────────────────────

  private loadCache(): Snapshot | null {
    const p = this.opts.files?.cache
    if (!p || !existsSync(p)) return null
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as Snapshot
    } catch {
      return null
    }
  }

  private saveCache(): void {
    const p = this.opts.files?.cache
    if (!p) return
    try {
      writeFileSync(`${p}.tmp`, JSON.stringify(this.snap), { mode: 0o600 })
      renameSync(`${p}.tmp`, p)
    } catch {}
  }
}
