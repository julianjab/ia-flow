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

import { short } from '../model/cards.js'
import { clip } from '../model/format.js'
import type { Snapshot } from '../model/snapshot.js'
import {
  type AskSpec,
  askRequest,
  confirmsInAsk,
  desiredAsks,
  holdsOf,
  noticeFor,
  OWNER,
  type Plan,
  planFor,
} from '../pulse/asks.js'
import { type Assistant, failedBack, failPrompt, reasonText } from '../pulse/assist.js'
import { annotation, annotationKey, type Pane, target } from '../pulse/custodia.js'
import type { AskEvent, PulseLink } from '../pulse/link.js'
import { mergeHold, type PrFacts } from '../pulse/merge.js'
import { Reads } from './reads.js'

type Open = { id: string; spec: AskSpec; handled?: boolean }

/** `where`: quién no contestó, si no fue el runner. */
export type ActionResult = { ok: boolean; message: string; status?: number; where?: string }
export type ActionRunner = (ref: string, action: string, comment?: string) => Promise<ActionResult>

/** Los sufijos de las preguntas de seguimiento: se quitan para saber de qué pregunta base son. */
const FOLLOW = /(:(changes|confirm|text|again-\d+|later-\d+|assist-\d+))+$/
/** La pregunta de la que sale `key`: sin los sufijos de seguimiento. */
const baseOf = (key: string): string => key.replace(FOLLOW, '')
/** De qué trata una key: `merge:acme/web#7`, sin desde cuándo espera la card. */
const topicOf = (key: string): string => key.split(':').slice(1, 3).join(':')
const DONE_DAYS = 14
/** Cada cuánto se relee, sin caché, un PR que todavía no se puede preguntar. */
const HELD_MS = 30_000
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

/** Una pregunta que espera al runner para volver: la que se hará, cuándo falló y con qué. */
type Retry = { spec: AskSpec; at: number }

/** Lo que dice la pregunta que vuelve: que el runner no contestó, con qué error, y su detalle de antes. */
export function retryDetail(spec: AskSpec, result: ActionResult): string {
  const why = result.status === undefined ? 'no contestó' : `contestó ${result.status}`
  const msg = result.message.replace(/\s+/g, ' ').trim().slice(0, 200)
  const note = `La última vez ${result.where ?? 'el runner'} ${why}${msg ? ` («${msg}»)` : ''} y no se hizo nada: vuelve a decidir.`
  return [note, spec.detail].filter(Boolean).join('\n\n')
}

const withNote = (note: string, detail?: string) =>
  [note, detail].filter(Boolean).join('\n\n').slice(0, 4000)

/** Las que esperaban al runner, de `asks.json`. */
function retriesOf(raw: unknown): Map<string, Retry> {
  const out = new Map<string, Retry>()
  for (const [k, r] of Object.entries((raw ?? {}) as Record<string, Retry>))
    if (r?.spec && typeof r.at === 'number') out.set(k, r)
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
  /** Las que esperan al runner para volver a preguntarse, por la key de su pregunta base. */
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
  /** Las que Julián dejó para después, por key base: si se rehacen, siguen en «pueden esperar». */
  private later = new Map<string, number>()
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
  /** Las keys de las preguntas que pide la última lectura. */
  private wanted = new Set<string>()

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
      let next: Snapshot | null = snap
      while (next) {
        this.queued = null
        await this.syncOnce(next, now)
        next = this.queued
      }
    })().finally(() => {
      this.running = null
    })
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
      const base = baseOf(key)
      if (keys.has(base)) {
        this.background(this.onAsk(l.ask))
        continue
      }
      this.open.delete(key)
      this.done.set(key, Date.now())
      const said = clip(l.ask.answer?.note || l.ask.answer?.text || '', 600)
      const why = this.holds[o.spec.ref] ?? 'la card ya no espera lo mismo'
      const text = `Contestaste «${said}» con pulse-iaflow apagado y no se hizo nada: ${why}.`
      this.rearmIfMerge(base)
      // la dice la pregunta que haya ahora sobre lo mismo; sin ninguna, sólo el aviso
      if (this.isHeld(base) || [...keys].some((k) => topicOf(k) === topicOf(base)))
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

  /** La próxima vez que haga falta esa pregunta de merge sale con otra key: con la misma no volvería nunca. */
  private rearmIfMerge(base: string): void {
    if (base.startsWith('iaflow:merge:'))
      this.rearm.set(base, Math.max(Date.now(), (this.rearm.get(base) ?? 0) + 1))
  }

  /** Si la pregunta base todavía espera, también un merge que por ahora no se pregunta. */
  private alive(base: string): boolean {
    return this.wanted.has(base) || this.isHeld(base)
  }

  /** Lo del PR con que se hizo la pregunta de merge que está abierta. */
  private shown(ref: string): PrFacts | undefined {
    for (const [key, o] of this.open)
      if (!o.handled && key.startsWith(`iaflow:merge:${ref}:`) && o.spec.facts) return o.spec.facts
    return undefined
  }

  private isHeld(base: string): boolean {
    return topicOf(base).startsWith('merge:') && this.holds[topicOf(base).slice(6)] !== undefined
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
    for (const c of snap.cards) {
      if (c.kind !== 'merge') continue
      // antes de preguntar, lo de ahora (no los 5 min de la caché): si el PR sigue abierto, su CI y sus reviews. Uno
      // que todavía no se puede preguntar se relee seguido, pero no en cada vuelta: puede pasar días así
      const asked = [...this.open.keys()].some((k) => k.startsWith(`iaflow:merge:${c.ref}:`))
      const since = this.held.get(c.ref)
      const fresh = since === undefined ? !asked : now - since >= HELD_MS
      const f = await this.opts.prFacts(c.ref, fresh).catch(() => undefined)
      // si no se pudo leer, una pregunta ya abierta no se retira: antes de mergear se vuelve a mirar
      const facts = f ?? this.shown(c.ref)
      if (facts) prFacts[c.ref] = facts
      if (!mergeHold(facts)) this.held.delete(c.ref)
      else if (fresh || since === undefined) this.held.set(c.ref, now)
    }
    const want = desiredAsks(snap, prFacts)
    const holds = holdsOf(snap, prFacts)
    if (JSON.stringify(holds) !== JSON.stringify(this.holds)) this.opts.holds?.(holds)
    this.holds = holds
    for (const ref of [...this.held.keys()]) if (!(ref in this.holds)) this.held.delete(ref)
    const keys = new Set(want.map((s) => s.key))
    this.wanted = keys
    this.runLate(keys, snap)
    for (const l of this.legacy.splice(0)) {
      await this.link.unask(l.id).catch(() => {})
      this.retry.set(baseOf(l.spec.key), { spec: l.spec, at: 0 })
    }
    for (const t of this.notes.keys())
      if (!snap.cards.some((c) => t.endsWith(`:${c.ref}`))) this.notes.delete(t)
    const heads = new Map(want.map((s) => [s.key, s.head]))
    // las que ya no hacen falta (la card avanzó por otro lado, o el CI de su PR volvió a correr) se
    // retiran; las de seguimiento siguen mientras su card espere. La de un PR con otro commit se rehace
    for (const [key, o] of [...this.open]) {
      const base = baseOf(key)
      if (this.late.has(key)) continue
      const moved =
        !o.handled && heads.get(base) !== o.spec.head && base.startsWith('iaflow:merge:')
      if (keys.has(base) && !moved) continue
      if (!o.handled) {
        await this.link.unask(o.id).catch(() => {})
        this.opts.log(`retirada ${o.spec.kind} de ${o.spec.ref}`)
        // una key nueva cada vez: la misma que se retiró, pulse-termd la devolvería retirada
        this.rearmIfMerge(base)
      }
      this.open.delete(key)
    }
    for (const raw of want) {
      const spec = this.rearmed(raw)
      if (this.open.has(spec.key) || this.done.has(spec.key)) continue
      const note = this.notes.get(topicOf(raw.key))
      await this.ask(note ? { ...spec, detail: withNote(note, spec.detail) } : spec)
      this.notes.delete(topicOf(raw.key))
    }
    await this.retryAsks(keys, snap, now)
    for (const p of this.reads.drop((base) => this.alive(base)))
      await this.notice(
        `No leí lo que escribiste sobre ${short(p.from.ref)}: ya no hacía falta`,
        `Escribiste: «${clip(p.text, 600)}»`,
        `iaflow:kept:${p.from.ref}`,
      )
    this.save()
    // aparte: el asistente puede tardar y no frena la sincronización
    this.background(this.reads.due())
  }

  /** La pregunta con la key con que vuelve, si se retiró antes con su card esperando todavía. */
  private rearmed(spec: AskSpec): AskSpec {
    const at = this.rearm.get(spec.key)
    return at === undefined ? spec : { ...spec, key: `${spec.key}:again-${at}` }
  }

  /** Las que esperan al runner: se olvidan si la card ya no espera esa decisión, vuelven cuando toca. */
  private async retryAsks(keys: Set<string>, snap: Snapshot, now: number): Promise<void> {
    for (const [base, r] of [...this.retry]) {
      if (!keys.has(base)) {
        // un merge que espera al CI o a un review vuelve cuando se pueda preguntar
        if (this.isHeld(base)) this.rearmIfMerge(base)
        this.retry.delete(base)
      } else if (retryDue(r, snap, now)) {
        this.retry.delete(base)
        await this.ask(r.spec)
      }
    }
  }

  /** Pregunta, o la deja para cuando se pueda: con pulse-termd o el runner caídos la decisión no se pierde. */
  private async askSoon(spec: AskSpec): Promise<void> {
    const base = baseOf(spec.key)
    if (this.last && !this.wanted.has(base)) {
      if (this.isHeld(base)) this.rearmIfMerge(base)
      this.opts.log(`${spec.kind} de ${spec.ref}: ya no se pregunta, la card cambió`)
    } else if (this.link.up && !this.down) {
      try {
        return await this.ask(spec)
      } catch (e) {
        this.opts.log(`pregunta ${spec.kind} de ${spec.ref}: ${(e as Error).message}`)
        this.retry.set(base, { spec, at: Date.now() })
      }
    } else this.retry.set(base, { spec, at: Date.now() })
    this.save()
  }

  private async ask(raw: AskSpec): Promise<void> {
    const spec: AskSpec = {
      ...raw,
      ...(this.later.has(baseOf(raw.key)) ? { lane: 'later' as const } : {}),
      // con ask_lane, la ventana confirma el merge; se decide al crearla, no al contestarla
      ...(raw.confirms ? { confirm_in_ask: confirmsInAsk(this.link.features) } : {}),
    }
    const ask = await this.link.ask(askRequest(spec, this.link.features))
    if (ask.deprecated) this.opts.log(`pulse-termd, ${spec.kind} de ${spec.ref}: ${ask.deprecated}`)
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

  /** Una pregunta cambió en pulse-termd: si es nuestra y la contestaron, se hace lo que dijo, una vez. */
  async onAsk(ask: AskEvent): Promise<void> {
    if (ask.owner !== OWNER || !ask.key) return
    const o = this.open.get(ask.key)
    if (!o) return
    if (ask.state === 'withdrawn') {
      this.open.delete(ask.key)
      this.save()
      return
    }
    if (ask.state !== 'answered' || !ask.answer || o.handled) return
    o.handled = true
    if (this.done.has(ask.key)) {
      this.save()
      return
    }
    this.done.set(ask.key, Date.now())
    this.save()
    const where = ask.answered?.where ?? ask.answer.by
    const plan = planFor(o.spec, { ...ask.answer, where })
    this.opts.log(`respuesta a ${o.spec.kind} de ${o.spec.ref} por ${where ?? '?'}: ${plan.do}`)
    await this.execute(plan, o.spec)
  }

  private async execute(plan: Plan, from: AskSpec): Promise<void> {
    if (plan.do === 'ask') return this.askSoon(plan.spec)
    if (plan.do === 'assist')
      return this.reads.add(baseOf(from.key), {
        text: plan.text,
        from: plan.from,
        turns: plan.turns,
      })
    if (plan.do === 'nothing') return
    // «Lo veo después» no contesta: la pregunta vuelve, ahora en «pueden esperar» (`lane: later`), y ahí sigue aunque
    // se rehaga. Con el runner caído no se vuelve a crear: espera a que conteste, como una que falló (T661)
    if (plan.do === 'later') {
      this.later.set(baseOf(from.key), Date.now())
      return this.askSoon({
        ...from,
        lane: 'later',
        key: `${from.key.replace(/:later-\d+$/, '')}:later-${Date.now()}`,
      })
    }
    if (plan.action === 'merge') {
      const stop = await this.checkMerge(from)
      if (stop) return stop.ok === false ? this.failed(plan, from, stop) : undefined
    }
    this.doing.set(from.key, from)
    this.save()
    let result: ActionResult
    try {
      result = await this.opts.runAction(plan.ref, plan.action, plan.comment)
    } catch (err) {
      result = {
        ok: false,
        message: (err as Error).message,
        status: (err as { status?: number }).status,
      }
    }
    this.doing.delete(from.key)
    this.save()
    if (!result.ok) return this.failed(plan, from, result)
    this.opts.log(`${plan.action} ${plan.ref}: ok`)
    await this.said(plan, result)
    this.opts.afterAction()
  }

  /**
   * Justo antes de mergear, con el PR recién leído: que sea el commit que Julián vio y que siga cumpliendo lo que se
   * pide para preguntarlo. Si no, no se mergea y la pregunta vuelve diciendo qué cambió. Nada, se puede mergear.
   */
  private async checkMerge(from: AskSpec): Promise<ActionResult | { ok: true } | undefined> {
    const f = await this.opts.prFacts(from.ref, true).catch(() => undefined)
    if (!f)
      return {
        ok: false,
        where: 'GitHub',
        message: 'no pude leer el PR para comprobar que nada cambió',
      }
    const short7 = (sha: string | undefined) => sha?.slice(0, 7) ?? 'otro'
    const why =
      f.state !== 'OPEN'
        ? `el PR ya está ${f.state === 'MERGED' ? 'mergeado' : 'cerrado'}`
        : f.head !== from.head
          ? `el PR tiene otros commits (viste ${short7(from.head)}, va en ${short7(f.head)})`
          : mergeHold(f)
    if (!why) return undefined
    const base = baseOf(from.key)
    this.opts.log(`merge ${from.ref}: no corrió, el PR cambió`)
    await this.notice(`No mergeé ${short(from.ref)}: ${why}`, '', `iaflow:merge:${from.ref}`)
    if (f.state === 'OPEN') {
      this.rearmIfMerge(base)
      this.notes.set(topicOf(base), `Dijiste que lo mergeara y no lo hice: ${why}.`)
      this.save()
      if (this.last) this.background(this.sync(this.last))
    }
    this.opts.afterAction()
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
    const base = baseOf(from.key)
    const at = Date.now()
    if (result.status === undefined || result.status >= 500) {
      const key = `${from.key.replace(/:again-\d+$/, '')}:again-${at}`
      this.retry.set(base, { spec: { ...from, key, detail: retryDetail(from, result) }, at })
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
    this.retry.set(base, plain)
    this.save()
    await this.said(plan, result)
    this.opts.afterAction()
    const reply = await this.opts
      .assist?.(failPrompt(from.from ?? from, plan.action, result.message))
      .catch(() => undefined)
    if (this.retry.get(base) !== plain) return
    this.retry.delete(base)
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
        const old = (v.spec as { said?: { from?: AskSpec } }).said?.from
        if (!old) this.open.set(k, v)
        else if (!v.handled)
          this.legacy.push({ id: v.id, spec: { ...old, key: `${baseOf(k)}:again-${Date.now()}` } })
      }
      const cut = Date.now() - DONE_DAYS * 86_400_000
      // lo que se olvida es la decisión entera, no una de sus keys: con «Lo veo después» la pregunta sigue abierta con
      // otra key, y olvidar la primera a los 14 días volvía a preguntar lo mismo (pulse-term/T1470)
      const keep = new Set([...this.open.keys()].map(baseOf))
      const done = Object.entries((raw?.done ?? {}) as Record<string, number>).filter(
        ([, at]) => typeof at === 'number',
      )
      for (const [k, at] of done) if (at > cut) keep.add(baseOf(k))
      for (const [k, at] of done) if (keep.has(baseOf(k))) this.done.set(k, at)
      this.retry = retriesOf(raw?.retry)
      for (const [k, at] of Object.entries((raw?.rearm ?? {}) as Record<string, number>))
        if (typeof at === 'number' && at > cut) this.rearm.set(k, at)
      for (const [k, at] of Object.entries((raw?.later ?? {}) as Record<string, number>))
        if (typeof at === 'number' && at > cut) this.later.set(k, at)
      for (const [k, t] of Object.entries((raw?.notes ?? {}) as Record<string, string>))
        if (typeof t === 'string') this.notes.set(k, t)
      this.reads.load(raw?.reads)
      // se cortó a la mitad: no se repite, se vuelve a preguntar si la card sigue esperando lo mismo
      for (const spec of Object.values((raw?.doing ?? {}) as Record<string, AskSpec>)) {
        const at = Date.now()
        const note = 'pulse-iaflow se reinició mientras hacía lo que contestaste: no sé si se hizo.'
        this.retry.set(baseOf(spec.key), {
          spec: { ...spec, key: `${spec.key}:again-${at}`, detail: withNote(note, spec.detail) },
          at,
        })
      }
    } catch {}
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
        doing: Object.fromEntries(this.doing),
        reads: this.reads.saved,
      }
      writeFileSync(`${p}.tmp`, JSON.stringify(body), { mode: 0o600 })
      renameSync(`${p}.tmp`, p)
    } catch {}
  }
}
