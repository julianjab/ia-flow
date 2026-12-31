/**
 * Lo que pulse-iaflowd mantiene en pulse-termd: las preguntas abiertas (una por decisión que espera
 * a Julián; se retiran solas cuando la card deja de esperar), lo que pasa al contestarlas (corre la
 * acción en el runner y deja un `notice` con lo que pasó) y los indicadores de la custodia.
 *
 * Guarda en `asks.json` qué pregunta es de qué card y qué respuestas ya se ejecutaron: una misma
 * `key` nunca corre dos veces (un reinicio, una bandeja que falló y volvió, o la misma pregunta que
 * pulse-termd devuelve por su `key`). Al conectarse cruza eso con las preguntas de pulse-termd para
 * levantar lo que se contestó con el daemon caído: se cumple con la siguiente lectura buena del runner, y sólo si la
 * card sigue esperando lo mismo. Un merge corre sólo sobre el commit que se vio (`checkMerge`). Una sola
 * sincronización a la vez.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { type Card, short } from '../model/cards.js'
import { clip } from '../model/format.js'
import type { Snapshot } from '../model/snapshot.js'
import {
  type AskSpec,
  askRequest,
  asksPrd,
  baseKey,
  confirmsInAsk,
  desiredAsks,
  follow,
  holdsOf,
  noticeFor,
  OWNER,
  type Plan,
  planFor,
  rebase,
  withNote,
} from '../pulse/asks.js'
import { type Assistant, failedBack, failPrompt, reasonText } from '../pulse/assist.js'
import { annotation, annotationKey, type Pane, target } from '../pulse/custodia.js'
import type { AskEvent, PulseLink } from '../pulse/link.js'
import { mergeHold, type PrFacts } from '../pulse/merge.js'
import { PRD_CHANGED, type Prd } from '../pulse/prd.js'
import { TokenError } from '../runner/token.js'
import { Reads } from './reads.js'
import { eventsBefore, RERUN_TEXT, type Rerun, type RerunReader, rerunEnd } from './reruns.js'

type Open = { id: string; spec: AskSpec; handled?: boolean }

/** `where`: quién no contestó, si no fue el runner. */
export type ActionResult = {
  ok: boolean
  message: string
  status?: number
  where?: string
  github_login?: string
}
export type ActionRunner = (ref: string, action: string, comment?: string) => Promise<ActionResult>

/**
 * De qué decisión es una key: es con lo que se guarda lo pendiente. La de un merge es la de su PR: el CI puede volver a
 * correr y la card volver con otra fecha, y sigue siendo la misma. La de un PRD, igual. Las demás, su pregunta base.
 */
const idOf = (key: string): string => {
  const base = baseKey(key)
  return lasts(base) ? `iaflow:${topicOf(base)}` : base
}
/** Las que esperan mientras la card siga en su etapa, aunque le cambie la fecha o corra algo un rato. */
const lasts = (key: string): boolean => /^iaflow:(merge|prd):/.test(key)
const isMerge = (key: string): boolean => key.startsWith('iaflow:merge:')
/** La card de una key. */
const refOf = (key: string): string => key.split(':')[2] ?? ''
/** De qué trata una key: `merge:acme/web#7`, sin desde cuándo espera la card. */
const topicOf = (key: string): string => key.split(':').slice(1, 3).join(':')
const DONE_DAYS = 14
/** Cada cuánto se relee, sin caché, un PR que todavía no se puede preguntar. */
const HELD_MS = 30_000
/** Cuánto se espera a que aparezca un check en un commit antes de preguntar sin ninguno. */
const NO_CHECKS_MS = 5 * 60_000
/** Cuántas cards se leen a la vez con `gh`: colgado, cada una tarda 20 s. */
const READ_AT_ONCE = 5
/** Cuánto se le da al asistente para explicar un fallo antes de que la pregunta vuelva sin él. */
const EXPLAIN_MS = 150_000
/**
 * Una decisión que el runner no pudo ejecutar (no contestó o dio 5xx) se vuelve a preguntar cuando
 * el runner contesta de nuevo: una lectura buena posterior al fallo y al menos `RETRY_MIN_MS`; o,
 * si sigue caído, a los `RETRY_MAX_MS`. Antes volvía al instante y, con el runner caído, la misma
 * pregunta llegaba tres veces seguidas sin decir por qué (pulse-term T656).
 */
export const RETRY_MIN_MS = 30_000
export const RETRY_MAX_MS = 10 * 60_000
/** Lo mismo para una nueva que pulse-termd no acepta: el doble cada vez, hasta `RETRY_MAX_MS`. */
type Refused = { at: number; wait: number }

/** Una pregunta que espera al runner para volver: la que se hará, cuándo falló y con qué. */
type Retry = { spec: AskSpec; at: number }

/** Con estos errores el pedido no llegó a salir. */
const NOT_SENT = /ENOTFOUND|ECONNREFUSED|Unable to connect/i

/** Lo que dice la pregunta que vuelve: que el runner no contestó, con qué error, y si alcanzó a hacerse. */
export function retryNote(result: ActionResult): string {
  const why = result.status === undefined ? 'no contestó' : `contestó ${result.status}`
  const msg = result.message.replace(/\s+/g, ' ').trim().slice(0, 200)
  // con `where` falló algo de antes de pedírselo al runner; sin él, el runner pudo hacerlo y no alcanzar a decirlo
  const sure = result.where || (result.status === undefined && NOT_SENT.test(result.message))
  const end = sure
    ? 'y no se hizo nada: vuelve a decidir.'
    : 'y no sé si alcanzó a hacerse: míralo antes de decidir otra vez.'
  return `La última vez ${result.where ?? 'el runner'} ${why}${msg ? ` («${msg}»)` : ''} ${end}`
}

/** La pregunta original de una del asistente de antes de T1479, con otra key: la suya ya se contestó o se retira. */
function originalOf(spec: AskSpec): AskSpec | undefined {
  const old = (spec as { said?: { from?: AskSpec } }).said?.from
  return old && { ...old, key: follow(baseKey(spec.key), 'again', Date.now()) }
}

/** Si la que está abierta sigue siendo la que se haría ahora: el mismo commit, el mismo PRD. */
const sameAsk = (o: Open, fresh: AskSpec): boolean =>
  !lasts(fresh.key) || fresh.head === o.spec.head

/** `fn` con cada uno de `list`, de a `n`. */
async function eachOf<T>(list: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  const left = [...list]
  const work = async () => {
    for (let x = left.shift(); x !== undefined; x = left.shift()) await fn(x)
  }
  await Promise.all(Array.from({ length: n }, work))
}

/** Las que esperaban al runner, de `asks.json`. */
function retriesOf(raw: unknown): Map<string, Retry> {
  const out = new Map<string, Retry>()
  for (const [k, r] of Object.entries((raw ?? {}) as Record<string, Retry>))
    if (r?.spec && typeof r.at === 'number')
      out.set(idOf(k), { spec: originalOf(r.spec) ?? r.spec, at: r.at })
  return out
}

/** Si la que espera al runner ya puede volver, con la última lectura `snap` y la hora `now`. */
export function retryDue(r: Pick<Retry, 'at'>, snap: Snapshot, now: number): boolean {
  if (now - r.at >= RETRY_MAX_MS) return true
  return snap.at > r.at && snap.runner.down_since === undefined && now - r.at >= RETRY_MIN_MS
}

export class PulseSync {
  private open = new Map<string, Open>()
  /** Las keys cuya respuesta ya se ejecutó, con cuándo (ms). */
  private done = new Map<string, number>()
  /**
   * Las que faltan por preguntar, por `idOf`: esperan al runner, a pulse-termd o a que la card vuelva de su CI. Salen de
   * aquí sólo cuando la pregunta ya existe.
   */
  private retry = new Map<string, Retry>()
  /**
   * Las preguntas de merge que se retiraron con la card todavía esperando (el CI volvió a correr),
   * por su key base, con cuándo: la que vuelve lleva `:again-<cuándo>`. Con la misma key, pulse-termd
   * devolvería la retirada y no se volvería a preguntar nunca.
   */
  private rearm = new Map<string, number>()
  /** Cuándo se leyó sin caché cada PR que no se puede preguntar todavía: se relee cada `HELD_MS`. */
  private held = new Map<string, number>()
  /** Por qué no se pregunta el merge de cada card que lo espera. */
  private holds: Record<string, string> = {}
  /** Las que Julián dejó para después, por `idOf`: si se rehacen, siguen en «pueden esperar». */
  private later = new Map<string, number>()
  /** El commit de cada merge que ya contestó, por `idOf`: con otro se puede preguntar otra vez. */
  private answered = new Map<string, string>()
  /** La etapa de la card cuando se podía preguntar cada merge, por `idOf`: mientras siga ahí, puede volver. */
  private stage = new Map<string, string>()
  /** Desde cuándo no tiene ningún check el commit de cada PR. */
  private bare = new Map<string, { head: string; at: number }>()
  /** Ya se le dijo a la vista qué está retenido. */
  private told = false
  /** Las que se mandaron a pulse-termd y no se sabe si llegaron, por key. */
  private sent = new Set<string>()
  /** Las que pulse-termd no aceptó, por `idOf`. */
  private refused = new Map<string, Refused>()
  /** Las revisiones que pidió y todavía no terminan, por `idOf`: al terminar se le pregunta otra vez, una. */
  private reruns = new Map<string, Rerun>()
  /** Lo que dice la pregunta cuando vuelve porque algo cambió, por tema (`topicOf`). */
  private notes = new Map<string, string>()
  /** Las que corren ahora: si el daemon muere en medio, no se sabe si se hicieron. */
  private doing = new Map<string, AskSpec>()
  /** Lo contestado con el daemon caído, hasta la siguiente lectura buena del runner. */
  private late = new Map<string, { ask: AskEvent; at: number }>()
  /** Las del asistente de antes de T1479 que quedaron abiertas: se cambian por la pregunta original. */
  private legacy: { id: string; spec: AskSpec }[] = []
  private readonly reads: Reads
  private last: Snapshot | null = null
  private custodia: { pane: string; custodia: boolean } | null = null
  private lastMeta = ''
  private running: Promise<void> | null = null
  /** Si la última lectura dice que el runner no contesta: entonces no se pregunta nada (T661). */
  private down = false
  private queued: Snapshot | null = null
  /** Las preguntas que pide la última lectura, por `idOf`. */
  private wanted = new Map<string, AskSpec>()

  constructor(
    private readonly link: PulseLink,
    private readonly opts: {
      asksPath: string | null
      enabled: () => boolean
      group: () => string
      runAction: ActionRunner
      prFacts: (ref: string, fresh?: boolean) => Promise<PrFacts | undefined>
      afterAction: () => void
      log: (msg: string) => void
      /** El asistente de pulse-term (`pulse-agent ask --read-only`); sin él, lo escrito queda guardado y se reintenta. */
      assist?: Assistant
      /** Los paneles de cada sincronización (los checkouts de «⤓ Aquí»). */
      panes?: (panes: Pane[]) => void
      /** Por qué no se pregunta cada merge que espera, para la vista. */
      holds?: (holds: Record<string, string>) => void
      /** El PRD de la card; con `since` (desde cuándo espera), sirve el ya leído para esa fecha. Sin él, el de ahora. */
      prd: (ref: string, since?: string) => Promise<Prd | undefined>
      /** Lo que se lee del runner para saber cuándo terminó una revisión pedida. */
      reruns?: RerunReader
    },
  ) {
    this.reads = new Reads({
      assist: opts.assist,
      save: () => this.save(),
      done: (plan, from) => this.execute(plan, from),
      kept: (p, reason) =>
        void this.notice(
          `Guardé lo que escribiste sobre ${short(p.from.ref)}`,
          `El asistente ${reasonText(reason)}. Lo reintento solo; si en 24 h no pudo, la pregunta vuelve con tu texto.`,
          `iaflow:kept:${p.from.ref}`,
        ),
      log: opts.log,
      ready: (id) => this.wanted.has(id) || this.isHeld(id),
    })
    this.load()
  }

  /** Para los reintentos de lo escrito: lo pendiente queda en `asks.json`. */
  stop(): void {
    this.reads.stop()
  }

  /**
   * Pone al día preguntas e indicadores. Si ya hay una corriendo, ésta queda en cola (sólo la
   * última) y corre al terminar: nunca dos a la vez.
   */
  sync(snap: Snapshot, now = Date.now()): Promise<void> {
    if (this.running) {
      this.queued = snap
      return this.running
    }
    this.running = (async () => {
      try {
        let next: Snapshot | null = snap
        while (next) {
          this.queued = null
          await this.syncOnce(next, now)
          next = this.queued
        }
      } finally {
        // en el mismo paso que ve la cola vacía: después, un pedido que llegue justo ahí se perdería
        this.running = null
      }
    })()
    return this.running
  }

  private async syncOnce(snap: Snapshot, now: number): Promise<void> {
    if (!this.link.up) return
    await this.annotate(snap, now).catch((e) => this.opts.log(`annotate: ${(e as Error).message}`))
    // sin una lectura buena del runner no se pregunta ni se retira nada; con el runner caído tampoco: lo que se
    // sabe es viejo (un PR ya mergeado volvía a preguntarse, T661)
    this.down = snap.runner.down_since !== undefined
    this.last = snap
    if (this.opts.enabled() && snap.at > 0 && !this.down)
      await this.syncAsks(snap, now).catch((e) => this.opts.log(`asks: ${(e as Error).message}`))
  }

  /** Al conectarse: las preguntas que se contestaron o se retiraron con el daemon caído. */
  async recover(): Promise<void> {
    if (!this.link.up || !this.open.size) return
    const asks = await this.link.asks().catch(() => null)
    if (!asks) return
    const byId = new Map(asks.filter((a) => a.owner === OWNER).map((a) => [a.id, a]))
    for (const [key, o] of [...this.open]) {
      const a = byId.get(o.id)
      if (!a || a.state === 'withdrawn') {
        this.open.delete(key)
        if (a) this.done.set(key, Date.now())
      } else if (a.state === 'answered' && !o.handled)
        this.late.set(key, { ask: { ...a, key }, at: Date.now() })
    }
    this.save()
    // lo que se sabe del runner es de antes: se cumple con la lectura que viene
    if (this.late.size) this.opts.afterAction()
  }

  /**
   * Lo que se contestó con el daemon caído: se cumple una vez y sólo si la card espera lo mismo. Si no, la pregunta
   * que haya ahora dice que no se hizo nada y por qué.
   */
  private runLate(keys: Set<string>, snap: Snapshot): void {
    for (const [key, l] of [...this.late]) {
      if (snap.at <= l.at) continue
      this.late.delete(key)
      const o = this.open.get(key)
      if (!o || o.handled) continue
      const base = baseKey(key)
      const id = idOf(key)
      // un PRD sigue siendo el mismo aunque cambie la fecha; aprobarlo comprueba el texto
      if (keys.has(base) || (lasts(id) && !isMerge(id) && this.wanted.has(id))) {
        this.background(this.onAsk(l.ask))
        continue
      }
      this.open.delete(key)
      this.done.set(key, Date.now())
      const said = clip(l.ask.answer?.note || l.ask.answer?.text || '', 600)
      const why = this.holds[o.spec.ref] ?? 'la card ya no espera lo mismo'
      const text = `Contestaste «${said}» con pulse-iaflow apagado y no se hizo nada: ${why}.`
      this.rearmAsk(base)
      // la dice la pregunta que haya ahora sobre lo mismo; sin ninguna, sólo el aviso
      if (this.alive(idOf(key)) || [...keys].some((k) => topicOf(k) === topicOf(base)))
        this.notes.set(topicOf(base), text)
      this.background(
        this.notice(`Sin hacer en ${short(o.spec.ref)}: ${why}`, text, `iaflow:late:${o.spec.ref}`),
      )
    }
  }

  private background(p: Promise<unknown>): void {
    p.catch((e) => this.opts.log(`preguntas: ${(e as Error).message}`))
  }

  private notice(title: string, detail: string, key: string): Promise<unknown> {
    if (!this.link.up) return Promise.resolve()
    return this.link.notice({ title: clip(title, 120), detail, key, tone: 'warn' }).catch(() => {})
  }

  /** La próxima vez que haga falta esa pregunta sale con otra key: con la misma no volvería nunca. */
  private rearmAsk(base: string): void {
    if (lasts(base)) this.rearm.set(base, Math.max(Date.now(), (this.rearm.get(base) ?? 0) + 1))
  }

  /** Si la decisión todavía espera, también un merge que por ahora no se pregunta o cuya card salió a correr el CI. */
  private alive(id: string): boolean {
    return this.wanted.has(id) || this.isHeld(id) || this.parked(id)
  }

  /** Un merge o un PRD cuya card no lo espera ahora mismo (corre el CI, un agente) pero sigue en la misma etapa. */
  private parked(id: string): boolean {
    if (!lasts(id)) return false
    const card = this.last?.cards.find((c) => c.ref === refOf(id))
    const stage = this.stage.get(id)
    // sin `kind`, la bandeja ya no la tiene: no espera nada
    return (
      !!card?.kind &&
      (!isMerge(id) || !!card.pr) &&
      (stage === undefined || stage === (card.status ?? ''))
    )
  }

  /** Lo que se leyó de GitHub para la pregunta de merge o de PRD que está abierta. */
  private shown(id: string): AskSpec | undefined {
    for (const [key, o] of this.open) if (!o.handled && idOf(key) === id) return o.spec
    return undefined
  }

  private isHeld(id: string): boolean {
    return lasts(id) && this.holds[refOf(id)] !== undefined
  }

  /** `f` con lo que no dice GitHub: si ya se esperó lo suficiente a que su commit tuviera algún check. */
  private waited(ref: string, f: PrFacts | undefined, now: number): PrFacts | undefined {
    if (!f || f.checks) {
      if (f) this.bare.delete(ref)
      return f
    }
    const old = this.bare.get(ref)
    const since = old?.head === f.head ? old.at : now
    this.bare.set(ref, { head: f.head, at: since })
    return now - since >= NO_CHECKS_MS ? { ...f, no_checks: true } : f
  }

  private async annotate(snap: Snapshot, now: number): Promise<void> {
    const panes = await this.link.panes()
    this.opts.panes?.(panes)
    const next = target(panes, this.opts.group())
    if (this.custodia && (!next || next.pane !== this.custodia.pane)) {
      // la custodia cambió de panel: se limpia lo anotado en el anterior
      await this.link
        .annotate(this.custodia.pane, { indicators: null, icon: null, summary: null })
        .catch(() => {})
      this.lastMeta = ''
    }
    this.custodia = next
    if (!next) return
    const meta = annotation(snap, next.custodia, now)
    const key = annotationKey(meta, next.pane)
    if (key === this.lastMeta) return
    this.lastMeta = key
    await this.link.annotate(next.pane, meta)
  }

  private async syncAsks(snap: Snapshot, now: number): Promise<void> {
    const prFacts: Record<string, PrFacts> = {}
    const merge = async (c: Card) => {
      // antes de preguntar, lo de ahora (no los 5 min de la caché): si el PR sigue abierto, su CI y sus reviews. Uno
      // que todavía no se puede preguntar se relee seguido, pero no en cada vuelta: puede pasar días así
      const asked = [...this.open.keys()].some((k) => k.startsWith(`iaflow:merge:${c.ref}:`))
      const since = this.held.get(c.ref)
      const fresh = since === undefined ? !asked : now - since >= HELD_MS
      const f = this.waited(
        c.ref,
        await this.opts.prFacts(c.ref, fresh).catch(() => undefined),
        now,
      )
      // si no se pudo leer, una pregunta ya abierta no se retira: antes de mergear se vuelve a mirar
      const facts = f ?? this.shown(`iaflow:merge:${c.ref}`)?.facts
      if (facts) prFacts[c.ref] = facts
      if (!mergeHold(facts)) this.held.delete(c.ref)
      else if (fresh || since === undefined) this.held.set(c.ref, now)
    }
    const prds: Record<string, Prd> = {}
    const prd = async (c: Card) => {
      const p =
        (await this.opts.prd(c.ref, c.since).catch(() => undefined)) ??
        this.shown(`iaflow:prd:${c.ref}`)?.prd
      if (p) prds[c.ref] = p
    }
    await eachOf(
      snap.cards.filter((c) => c.kind === 'merge' || asksPrd(c)),
      READ_AT_ONCE,
      (c) => (c.kind === 'merge' ? merge(c) : prd(c)),
    )
    const want = desiredAsks(snap, prFacts, prds)
    const holds = holdsOf(snap, prFacts, prds)
    // la primera vez se dice siempre: la vista arranca con lo que quedó en su caché
    if (!this.told || JSON.stringify(holds) !== JSON.stringify(this.holds)) this.opts.holds?.(holds)
    this.told = true
    this.holds = holds
    for (const ref of [...this.held.keys()]) if (!(ref in this.holds)) this.held.delete(ref)
    const keys = new Set(want.map((s) => s.key))
    this.wanted = new Map(want.map((x) => [idOf(x.key), x]))
    for (const c of snap.cards) {
      for (const id of [`iaflow:merge:${c.ref}`, `iaflow:prd:${c.ref}`])
        if (this.wanted.has(id) || this.isHeld(id)) this.stage.set(id, c.status ?? '')
    }
    for (const ref of [...this.bare.keys()])
      if (!snap.cards.some((c) => c.ref === ref)) this.bare.delete(ref)
    this.runLate(keys, snap)
    for (const l of this.legacy) {
      await this.link.unask(l.id).catch(() => {})
      this.retry.set(idOf(l.spec.key), { spec: l.spec, at: 0 })
    }
    this.legacy = []
    for (const t of this.notes.keys())
      if (!snap.cards.some((c) => t.endsWith(`:${c.ref}`))) this.notes.delete(t)
    // las que ya no hacen falta (la card avanzó por otro lado, o el CI de su PR volvió a correr) se
    // retiran; las de seguimiento siguen mientras su card espere. La de un PR con otro commit se rehace
    for (const [key, o] of [...this.open]) {
      const id = idOf(key)
      if (this.late.has(key)) continue
      const fresh = this.wanted.get(id)
      if (fresh && (o.handled || sameAsk(o, fresh))) continue
      if (!o.handled) {
        await this.link.unask(o.id).catch(() => {})
        this.opts.log(`retirada ${o.spec.kind} de ${o.spec.ref}`)
        // una key nueva cada vez: la misma que se retiró, pulse-termd la devolvería retirada
        this.rearmAsk(baseKey(key))
        this.answered.delete(id)
        // la que ya le contestaba algo que escribió vuelve con eso, no vacía
        if (lasts(id) && o.spec.turns?.length && this.alive(id) && !this.retry.has(id))
          this.retry.set(id, {
            spec: { ...o.spec, key: follow(key, 'again', Date.now()) },
            at: 0,
          })
        else if (fresh?.kind === 'prd' && o.spec.head) this.notes.set(topicOf(id), PRD_CHANGED)
      }
      this.open.delete(key)
    }
    await this.endReruns(now)
    const busy = new Set([...this.doing.keys(), ...this.unhandled()].map(idOf))
    for (const raw of want) {
      const id = idOf(raw.key)
      // de ésa ya hay una abierta, una acción corriendo, algo sin leer o una que vuelve con más que decir
      if (busy.has(id) || this.reads.has(id) || this.retry.has(id)) continue
      const note = this.notes.get(topicOf(raw.key))
      if (!note && this.settled(raw, id)) continue
      // lo que hay que decir se dice, aunque ya haya contestado una con esa key
      if (note && this.done.has(this.rearmed(raw).key)) this.rearmAsk(raw.key)
      const spec = this.rearmed(raw)
      if (this.done.has(spec.key)) continue
      const no = this.refused.get(id)
      if (no && now - no.at < no.wait) continue
      if (await this.tryAsk(note ? withNote(spec, note) : spec)) this.notes.delete(topicOf(raw.key))
      else
        this.refused.set(id, {
          at: now,
          wait: no ? Math.min(no.wait * 2, RETRY_MAX_MS) : RETRY_MIN_MS,
        })
    }
    await this.retryAsks(snap, now)
    for (const p of this.reads.drop((id) => this.alive(id)))
      await this.notice(
        `No leí lo que escribiste sobre ${short(p.from.ref)}: ya no hacía falta`,
        `Escribiste: «${clip(p.text, 600)}»`,
        `iaflow:kept:${p.from.ref}`,
      )
    for (const k of this.sent) if (!this.alive(idOf(k))) this.sent.delete(k)
    // la card dejó la etapa: si vuelve, es otra decisión
    const gone = [this.stage, this.answered, this.later].flatMap((m) => [...m.keys()])
    for (const id of new Set(gone.filter((x) => lasts(x) && !this.alive(x))))
      for (const m of [this.stage, this.answered, this.later]) m.delete(id)
    this.save()
    // aparte: el asistente puede tardar y no frena la sincronización
    this.background(this.reads.due(now))
  }

  /** Las revisiones pedidas que ya terminaron: la pregunta vuelve y lo dice, una vez por pedido. */
  private async endReruns(now: number): Promise<void> {
    if (!this.opts.reruns) return
    for (const [id, w] of [...this.reruns]) {
      if (!this.alive(id)) {
        this.reruns.delete(id)
        continue
      }
      const end = await rerunEnd(w, this.opts.reruns, now)
      if (!end) continue
      this.opts.log(`revisión pedida de ${w.ref}: ${end}`)
      this.reruns.delete(id)
      // la esperaba: no vuelve a «pueden esperar»
      this.later.delete(id)
      const text = RERUN_TEXT[end]
      const next = this.retry.get(id)
      if (next) next.spec = withNote(next.spec, text)
      else if (!this.reads.has(id) && !this.shown(id)) this.notes.set(topicOf(id), text)
    }
  }

  private unhandled(): string[] {
    return [...this.open].filter(([, o]) => !o.handled).map(([key]) => key)
  }

  /**
   * Si ya contestó ese merge sin mergearlo (canceló, comentó) y el PR sigue en el mismo commit: calla, aunque a la card
   * le cambie la fecha. Con otro commit se pregunta otra vez.
   */
  private settled(spec: AskSpec, id: string): boolean {
    if (!isMerge(id) || !spec.head) return false
    const seen = this.answered.get(id)
    if (seen === undefined) {
      // de una contestada por una versión anterior no se sabe el commit: cuenta desde éste
      if (this.done.has(this.rearmed(spec).key)) this.answered.set(id, spec.head)
      return false
    }
    if (seen === spec.head) return true
    if (this.done.has(this.rearmed(spec).key)) this.rearmAsk(spec.key)
    return false
  }

  /** La pregunta con la key con que vuelve, si se retiró antes con su card esperando todavía. */
  private rearmed(spec: AskSpec): AskSpec {
    const at = this.rearm.get(spec.key)
    return at === undefined ? spec : { ...spec, key: follow(spec.key, 'again', at) }
  }

  /** Las que faltan por preguntar: vuelven cuando toca; se olvidan si la card ya no espera esa decisión. */
  private async retryAsks(snap: Snapshot, now: number): Promise<void> {
    for (const [id, r] of [...this.retry]) {
      const fresh = this.wanted.get(id)
      if (fresh) {
        if (!retryDue(r, snap, now)) continue
        // si pulse-termd no la acepta, espera como una que falló: no frena a las demás ni se pierde
        if (!(await this.tryAsk(rebase(r.spec, fresh, baseKey(r.spec.key))))) r.at = now
      } else if (!this.alive(id)) {
        this.retry.delete(id)
        if (r.spec.turns?.length)
          await this.notice(
            `Lo que escribiste sobre ${short(r.spec.ref)} ya no hace falta`,
            clip(r.spec.top ?? '', 600),
            `iaflow:kept:${r.spec.ref}`,
          )
      }
    }
  }

  /**
   * Pregunta, o la deja para cuando se pueda: con pulse-termd o el runner caídos, el PR retenido o la card corriendo su
   * CI, la decisión no se pierde. Queda guardada antes de preguntar.
   */
  private async askSoon(spec: AskSpec): Promise<void> {
    const id = idOf(spec.key)
    const entry = { spec, at: 0 }
    this.retry.set(id, entry)
    this.save()
    const fresh = this.wanted.get(id)
    if (this.last && !fresh) {
      this.opts.log(`${spec.kind} de ${spec.ref}: por ahora no se pregunta, la card cambió`)
      return
    }
    const now = fresh ? rebase(spec, fresh, baseKey(spec.key)) : spec
    if (this.link.up && !this.down && (await this.tryAsk(now))) return
    entry.at = Date.now()
    this.save()
  }

  /** `ask`, sin que el error de una corte lo demás: queda en el registro. */
  private async tryAsk(spec: AskSpec): Promise<boolean> {
    try {
      await this.ask(spec)
      return true
    } catch (e) {
      this.opts.log(
        `pregunta ${spec.kind} de ${spec.ref}: no la pude hacer (${(e as Error).message})`,
      )
      return false
    }
  }

  /** `fresh`: con una key recién hecha, que no puede tener una vieja. */
  private async ask(raw: AskSpec, fresh = false): Promise<void> {
    const spec: AskSpec = {
      ...raw,
      ...(this.later.has(idOf(raw.key)) ? { lane: 'later' as const } : {}),
      // con ask_lane, la ventana confirma el merge; se decide al crearla, no al contestarla
      ...(raw.confirms ? { confirm_in_ask: confirmsInAsk(this.link.features) } : {}),
    }
    const req = askRequest(spec, this.link.features) as { meta: { seen: string } }
    // si la respuesta se pierde, la que vuelva contestada es de este pedido y no se hizo
    const before = this.sent.has(spec.key)
    this.sent.add(spec.key)
    this.save()
    const ask = await this.link.ask(req)
    const again = fresh ? undefined : this.stale(spec, ask, req.meta.seen, before)
    if (again !== undefined) return this.askAgain(spec, ask, again)
    this.sent.delete(spec.key)
    if (ask.deprecated) this.opts.log(`pulse-termd, ${spec.kind} de ${spec.ref}: ${ask.deprecated}`)
    this.retry.delete(idOf(spec.key))
    this.refused.delete(idOf(spec.key))
    this.answered.delete(idOf(spec.key))
    if (ask.state === 'withdrawn') {
      // la misma key ya existía y alguien la retiró: no se vuelve a preguntar
      this.done.set(spec.key, Date.now())
      this.save()
      return
    }
    this.open.set(spec.key, { id: ask.id, spec })
    this.save()
    this.opts.log(`pregunta ${spec.kind} de ${spec.ref} (${ask.id})`)
    if (ask.state === 'answered' && ask.answer) await this.onAsk({ ...ask, key: spec.key })
  }

  /**
   * Con una key que ya tenía, pulse-termd devuelve la pregunta vieja, también cerrada. Si no es la que se mandó
   * (`meta.seen`) o ya se contestó y no se sabe si se cumplió, se pregunta otra vez: lo que dice arriba, o `undefined`
   * si sirve. `before`: se había mandado antes y no se supo.
   */
  private stale(spec: AskSpec, ask: AskEvent, seen: string, before: boolean): string | undefined {
    const same = ask.meta?.seen === seen
    if (ask.state === 'answered' && !(same && before)) {
      const said = clip(ask.answer?.note || ask.answer?.text || '', 600)
      const when = same ? '' : ' cuando esta pregunta decía otra cosa'
      return before
        ? `Contestaste «${said}»${when}, y no se hizo nada.`
        : `Contestaste «${said}»${when} y no sé si se hizo: míralo antes de decidir otra vez.`
    }
    // la que él descartó sigue descartada, salvo que ahora decida otra cosa
    if (same || (ask.dismissed_by && !lasts(spec.key))) return undefined
    return spec.kind === 'prd' ? PRD_CHANGED : ''
  }

  /** Retira la vieja y pregunta con otra key. Queda guardada antes: si algo falla, se intenta después. */
  private async askAgain(spec: AskSpec, old: AskEvent, note: string): Promise<void> {
    if (old.state !== 'answered' && old.state !== 'withdrawn') await this.link.unask(old.id)
    this.opts.log(
      `${spec.kind} de ${spec.ref}: ${old.id} es una vieja con su key, pregunto otra vez`,
    )
    const next = {
      ...(note && !spec.top?.startsWith(note) ? withNote(spec, note) : spec),
      key: follow(spec.key, 'again', Date.now()),
    }
    this.done.set(spec.key, Date.now())
    this.retry.set(idOf(spec.key), { spec: next, at: 0 })
    this.save()
    await this.ask(next, true)
  }

  /** Una pregunta cambió en pulse-termd: si es nuestra y la contestaron, se hace lo que dijo, una vez. */
  async onAsk(ask: AskEvent): Promise<void> {
    if (ask.owner !== OWNER || !ask.key) return
    // por su id: a pulse-termd una key muy larga va recortada
    const [key, o] = [...this.open].find(([, x]) => x.id === ask.id) ?? []
    if (!key || !o) return
    if (ask.state === 'withdrawn') {
      this.open.delete(key)
      this.save()
      return
    }
    if (ask.state !== 'answered' || !ask.answer || o.handled) return
    o.handled = true
    if (this.done.has(key)) {
      this.save()
      return
    }
    const where = ask.answered?.where ?? ask.answer.by
    const plan = planFor(o.spec, { ...ask.answer, where })
    this.done.set(key, Date.now())
    if (o.spec.head) this.answered.set(idOf(key), o.spec.head)
    // en el mismo paso: contestada y sin nada anotado, un reinicio la dejaría callada
    if (plan.do === 'action') this.doing.set(o.spec.key, o.spec)
    this.save()
    this.opts.log(`respuesta a ${o.spec.kind} de ${o.spec.ref} por ${where ?? '?'}: ${plan.do}`)
    await this.execute(plan, o.spec)
  }

  private async execute(plan: Plan, from: AskSpec): Promise<void> {
    if (plan.do === 'ask') return this.askSoon(plan.spec)
    if (plan.do === 'assist')
      return this.reads.add(idOf(from.key), {
        text: plan.text,
        from: plan.from,
        turns: plan.turns,
      })
    if (plan.do === 'nothing') return
    // «Lo veo después» no contesta: la pregunta vuelve, ahora en «pueden esperar» (`lane: later`), y ahí sigue aunque
    // se rehaga. Con el runner caído no se vuelve a crear: espera a que conteste, como una que falló (T661)
    if (plan.do === 'later') {
      this.later.set(idOf(from.key), Date.now())
      return this.askSoon({
        ...from,
        lane: 'later',
        key: follow(from.key, 'later', Date.now()),
      })
    }
    // desde antes de comprobar el PR: si el daemon muere en medio, la pregunta vuelve y dice que no se sabe
    this.doing.set(from.key, from)
    this.save()
    if (plan.action === 'merge' || plan.action === 'approve_prd') {
      const stop = await (plan.action === 'merge' ? this.checkMerge(from) : this.checkPrd(from))
      if (stop) {
        this.doing.delete(from.key)
        if (!stop.ok) return this.failed(plan, from, stop)
        this.save()
        if (this.last) this.background(this.sync(this.last))
        return this.opts.afterAction()
      }
    }
    const reruns = plan.action === 'rerun_review' && isMerge(from.key) && this.opts.reruns
    const known = reruns ? await eventsBefore(reruns, plan.ref).catch(() => undefined) : undefined
    let result: ActionResult
    try {
      result = await this.opts.runAction(plan.ref, plan.action, plan.comment)
    } catch (err) {
      result = {
        ok: false,
        message: (err as Error).message,
        status: (err as { status?: number }).status,
        // sin el token de GitHub no se le pidió nada al runner
        ...(err instanceof TokenError ? { where: 'gh' } : {}),
      }
    }
    this.doing.delete(from.key)
    if (!result.ok) return this.failed(plan, from, result)
    if (reruns)
      this.reruns.set(idOf(from.key), {
        ref: plan.ref,
        at: Date.now(),
        known,
        login: result.github_login,
      })
    this.save()
    this.opts.log(`${plan.action} ${plan.ref}: ok`)
    await this.said(plan, result)
    this.opts.afterAction()
  }

  /**
   * Justo antes de mergear, con el PR recién leído: que sea el commit que Julián vio y que siga cumpliendo lo que se
   * pide para preguntarlo. Si no, no se mergea y la pregunta vuelve diciendo qué cambió. Nada, se puede mergear.
   */
  private async checkMerge(from: AskSpec): Promise<ActionResult | { ok: true } | undefined> {
    const got = await this.opts.prFacts(from.ref, true).catch(() => undefined)
    // si ya se le preguntó diciendo que no tiene checks, no se vuelve a esperar por ese commit
    const f =
      got && !got.checks && got.head === from.head && from.facts?.no_checks
        ? { ...got, no_checks: true as const }
        : this.waited(from.ref, got, Date.now())
    if (!f)
      return {
        ok: false,
        where: 'GitHub',
        message: 'no pude leer el PR para comprobar que nada cambió',
      }
    const short7 = (sha: string) => sha.slice(0, 7)
    const why =
      f.state !== 'OPEN'
        ? `el PR ya está ${f.state === 'MERGED' ? 'mergeado' : 'cerrado'}`
        : !from.head
          ? `esa pregunta no guardó qué commit viste (el PR va en ${short7(f.head)})`
          : f.head !== from.head
            ? `el PR tiene otros commits (viste ${short7(from.head)}, va en ${short7(f.head)})`
            : mergeHold(f)
    if (!why) return undefined
    const base = baseKey(from.key)
    this.opts.log(`merge ${from.ref}: no corrió, ${why}`)
    await this.notice(`No mergeé ${short(from.ref)}: ${why}`, '', `iaflow:merge:${from.ref}`)
    if (f.state === 'OPEN') {
      this.rearmAsk(base)
      this.notes.set(topicOf(base), `Dijiste que lo mergeara y no lo hice: ${why}.`)
    }
    return { ok: true }
  }

  /** Lo mismo antes de aprobar un PRD: que sea, entero, el texto de la pregunta que contestó. */
  private async checkPrd(from: AskSpec): Promise<ActionResult | { ok: true } | undefined> {
    const prd = await this.opts.prd(from.ref).catch(() => undefined)
    if (!prd)
      return {
        ok: false,
        where: 'GitHub',
        message: 'no pude leer el PRD para comprobar que nada cambió',
      }
    if (prd.hash === from.head) return undefined
    const why = from.head
      ? 'el PRD cambió después de que te lo mostré'
      : 'la pregunta no mostraba el PRD'
    const base = `iaflow:prd:${from.ref}`
    this.opts.log(`approve_prd ${from.ref}: no corrió, ${why}`)
    await this.notice(`No aprobé el PRD de ${short(from.ref)}: ${why}`, '', base)
    this.rearmAsk(baseKey(from.key))
    this.notes.set(
      topicOf(base),
      `Dijiste que lo aprobara y no lo hice: ${why}. Éste es el de ahora.`,
    )
    return { ok: true }
  }

  private async said(plan: Plan & { do: 'action' }, result: ActionResult): Promise<void> {
    const n = noticeFor(plan.action, plan.ref, result, plan.by)
    await this.link
      .notice({
        title: n.title,
        tone: n.tone,
        key: `iaflow:${plan.action}:${plan.ref}`,
        ...(result.ok ? {} : { detail: result.message.slice(0, 600) }),
      })
      .catch(() => {})
  }

  /**
   * Una acción que no se pudo hacer. El runner no contestó o falló él (5xx): la decisión no se pierde, vuelve a
   * preguntarse cuando conteste, diciendo qué pasó (`retryDue`, T656). Otro error: el asistente dice qué pasó y qué
   * propone, y la pregunta vuelve con eso. Nunca se repite ni se cambia la acción sola.
   */
  private async failed(
    plan: Plan & { do: 'action' },
    from: AskSpec,
    result: ActionResult,
  ): Promise<void> {
    this.opts.log(`${plan.action} ${plan.ref}: falló (${result.status ?? 'sin respuesta'})`)
    const id = idOf(from.key)
    const at = Date.now()
    // con un 2xx que no se entiende tampoco se sabe si se hizo
    if (result.status === undefined || result.status < 400 || result.status >= 500) {
      const key = follow(from.key, 'again', at)
      this.retry.set(id, { spec: { ...withNote(from, retryNote(result)), key }, at })
      this.save()
      await this.said(plan, result)
      this.opts.log(`${from.kind} de ${from.ref}: vuelve cuando el runner conteste`)
      this.opts.afterAction()
      return
    }
    // mientras el asistente lee, queda guardada sin su explicación: si el daemon se cae, vuelve así
    const plain = {
      spec: failedBack(from, plan.action, result.message, undefined, at),
      at: at + EXPLAIN_MS,
    }
    this.retry.set(id, plain)
    this.save()
    await this.said(plan, result)
    this.opts.afterAction()
    const reply = await this.opts
      .assist?.(failPrompt(from.from ?? from, plan.action, result.message))
      .catch(() => undefined)
    if (this.retry.get(id) !== plain) return
    await this.askSoon(failedBack(from, plan.action, result.message, reply, at))
  }

  /** Las que siguen abiertas (para `status`). */
  info(): { key: string; id: string; ref: string; kind: string }[] {
    return [...this.open.entries()].map(([key, o]) => ({
      key,
      id: o.id,
      ref: o.spec.ref,
      kind: o.spec.kind,
    }))
  }

  private load(): void {
    const p = this.opts.asksPath
    if (!p || !existsSync(p)) return
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      const open = (raw?.open ?? raw) as Record<string, Open>
      for (const [k, v] of Object.entries(open ?? {})) {
        if (!v?.id || !v.spec) continue
        const old = originalOf(v.spec)
        if (!old) this.open.set(k, v)
        else if (!v.handled) this.legacy.push({ id: v.id, spec: old })
      }
      for (const [k, w] of Object.entries((raw?.reruns ?? {}) as Record<string, Rerun>))
        if (w?.ref && typeof w.at === 'number') this.reruns.set(k, w)
      for (const k of raw?.sent ?? []) if (typeof k === 'string') this.sent.add(k)
      for (const l of (raw?.legacy ?? []) as { id: string; spec: AskSpec }[])
        if (l?.id && l.spec) this.legacy.push(l)
      const cut = Date.now() - DONE_DAYS * 86_400_000
      // lo que se olvida es la decisión entera, no una de sus keys: con «Lo veo después» la pregunta sigue abierta con
      // otra key, y olvidar la primera a los 14 días volvía a preguntar lo mismo (pulse-term/T1470)
      const keep = new Set([...this.open.keys()].map(baseKey))
      const done = Object.entries((raw?.done ?? {}) as Record<string, number>).filter(
        ([, at]) => typeof at === 'number',
      )
      for (const [k, at] of done) if (at > cut) keep.add(baseKey(k))
      for (const [k, at] of done) if (keep.has(baseKey(k))) this.done.set(k, at)
      this.retry = retriesOf(raw?.retry)
      for (const [k, at] of Object.entries((raw?.rearm ?? {}) as Record<string, number>))
        if (typeof at === 'number' && at > cut) this.rearm.set(k, at)
      for (const [k, at] of Object.entries((raw?.later ?? {}) as Record<string, number>))
        if (typeof at === 'number' && at > cut) this.later.set(idOf(k), at)
      for (const [k, t] of Object.entries((raw?.notes ?? {}) as Record<string, string>))
        if (typeof t === 'string') this.notes.set(k, t)
      this.reads.load(raw?.reads, idOf)
      for (const [k, head] of Object.entries((raw?.answered ?? {}) as Record<string, string>))
        if (typeof head === 'string') this.answered.set(k, head)
      for (const [k, stage] of Object.entries((raw?.stage ?? {}) as Record<string, string>))
        if (typeof stage === 'string') this.stage.set(k, stage)
      type Bare = { head: string; at: number }
      for (const [k, b] of Object.entries((raw?.bare ?? {}) as Record<string, Bare>))
        if (typeof b?.head === 'string' && typeof b.at === 'number') this.bare.set(k, b)
      // se cortó a la mitad: no se repite, se vuelve a preguntar si la card sigue esperando lo mismo
      for (const spec of Object.values((raw?.doing ?? {}) as Record<string, AskSpec>)) {
        const at = Date.now()
        const note = 'pulse-iaflow se reinició mientras hacía lo que contestaste: no sé si se hizo.'
        this.retry.set(idOf(spec.key), {
          spec: { ...withNote(spec, note), key: follow(spec.key, 'again', at) },
          at,
        })
      }
    } catch (e) {
      this.opts.log(`asks.json: no lo pude leer entero (${(e as Error).message})`)
    }
  }

  private save(): void {
    const p = this.opts.asksPath
    if (!p) return
    try {
      const body = {
        open: Object.fromEntries(this.open),
        done: Object.fromEntries(this.done),
        retry: Object.fromEntries(this.retry),
        rearm: Object.fromEntries(this.rearm),
        later: Object.fromEntries(this.later),
        notes: Object.fromEntries(this.notes),
        answered: Object.fromEntries(this.answered),
        stage: Object.fromEntries(this.stage),
        bare: Object.fromEntries(this.bare),
        legacy: this.legacy,
        sent: [...this.sent],
        reruns: Object.fromEntries(this.reruns),
        doing: Object.fromEntries(this.doing),
        reads: this.reads.saved,
      }
      writeFileSync(`${p}.tmp`, JSON.stringify(body), { mode: 0o600 })
      renameSync(`${p}.tmp`, p)
    } catch {}
  }
}
