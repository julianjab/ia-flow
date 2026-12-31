/**
 * Lo que pulse-iaflowd mantiene en pulse-termd: las preguntas abiertas (una por decisión que espera
 * a Julián; se retiran solas cuando la card deja de esperar), lo que pasa al contestarlas (corre la
 * acción en el runner y deja un `notice` con lo que pasó) y los indicadores de la custodia.
 *
 * Guarda en `asks.json` qué pregunta es de qué card y qué respuestas ya se ejecutaron: una misma
 * `key` nunca corre dos veces (un reinicio, una bandeja que falló y volvió, o la misma pregunta que
 * pulse-termd devuelve por su `key`). Al conectarse cruza eso con las preguntas de pulse-termd para
 * levantar lo que se contestó con el daemon caído. Una sola sincronización a la vez.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

import type { Snapshot } from '../model/snapshot.js'
import {
  type AskSpec,
  askRequest,
  checksGreen,
  confirmsInAsk,
  desiredAsks,
  noticeFor,
  OWNER,
  type Plan,
  type PrFacts,
  planFor,
} from '../pulse/asks.js'
import {
  type Assistant,
  type AssistReply,
  framed,
  framePrompt,
  planFromRead,
  readPrompt,
} from '../pulse/assist.js'
import { annotation, annotationKey, type Pane, target } from '../pulse/custodia.js'
import type { AskEvent, PulseLink } from '../pulse/link.js'

type Open = { id: string; spec: AskSpec; handled?: boolean }

export type ActionResult = { ok: boolean; message: string; status?: number }
export type ActionRunner = (ref: string, action: string, comment?: string) => Promise<ActionResult>

/** Los sufijos de las preguntas de seguimiento: se quitan para saber de qué pregunta base son. */
const FOLLOW = /(:(changes|confirm|text|again-\d+|later-\d+|assist-\d+))+$/
/** La pregunta de la que sale `key`: sin los sufijos de seguimiento. */
const baseOf = (key: string): string => key.replace(FOLLOW, '')
const DONE_DAYS = 14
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
  const note = `La última vez el runner ${why}${msg ? ` («${msg}»)` : ''} y no se hizo nada: vuelve a decidir.`
  return [note, spec.detail].filter(Boolean).join('\n\n')
}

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
  /** Lo último que se leyó de cada PR: mientras tenga checks pendientes, se relee sin caché. */
  private facts = new Map<string, PrFacts>()
  private custodia: { pane: string; custodia: boolean } | null = null
  private lastMeta = ''
  private running: Promise<void> | null = null
  /** Si la última lectura dice que el runner no contesta: entonces no se pregunta nada (T661). */
  private down = false
  private queued: Snapshot | null = null
  /** Las keys de las preguntas que pide la última lectura: una formulada que llega tarde sólo sale si sigue. */
  private wanted = new Set<string>()
  /** Las que el asistente está formulando, y las ya formuladas por key base (vuelven con `:again-`). */
  private framing = new Set<string>()
  private framedBy = new Map<string, AskSpec>()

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
      /** El asistente de pulse-term (`pulse-agent ask --read-only`); sin él, lo escrito vuelve con «Reintentar». */
      assist?: Assistant
      /** Los paneles de cada sincronización (los checkouts de «⤓ Aquí»). */
      panes?: (panes: Pane[]) => void
    },
  ) {
    this.load()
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
      } else if (a.state === 'answered') await this.onAsk({ ...a, key })
    }
    this.save()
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
    const merging = new Set<string>()
    for (const c of snap.cards) {
      if (c.kind !== 'merge') continue
      merging.add(c.ref)
      // antes de preguntar por primera vez, lo de ahora (no los 5 min de la caché): si el PR sigue
      // abierto; y mientras sus checks no terminen, también: la pregunta sale cuando quedan en verde
      // y una abierta se retira si vuelven a correr
      const asked = [...this.open.keys()].some((k) => k.startsWith(`iaflow:merge:${c.ref}:`))
      const fresh = !asked || !checksGreen(this.facts.get(c.ref))
      const f = await this.opts.prFacts(c.ref, fresh).catch(() => undefined)
      if (f) {
        prFacts[c.ref] = f
        this.facts.set(c.ref, f)
      }
    }
    for (const ref of [...this.facts.keys()]) if (!merging.has(ref)) this.facts.delete(ref)
    const want = desiredAsks(snap, prFacts)
    const keys = new Set(want.map((s) => s.key))
    this.wanted = keys
    for (const k of [...this.framedBy.keys()]) if (!keys.has(k)) this.framedBy.delete(k)
    // las que ya no hacen falta (la card avanzó por otro lado, o el CI de su PR volvió a correr) se
    // retiran; las de seguimiento siguen mientras su card espere
    for (const [key, o] of [...this.open]) {
      const base = baseOf(key)
      if (keys.has(base)) continue
      if (!o.handled) {
        await this.link.unask(o.id).catch(() => {})
        this.opts.log(`retirada ${o.spec.kind} de ${o.spec.ref}`)
        // una key nueva cada vez: la misma que se retiró, pulse-termd la devolvería retirada
        if (o.spec.kind === 'merge')
          this.rearm.set(base, Math.max(Date.now(), (this.rearm.get(base) ?? 0) + 1))
      }
      this.open.delete(key)
    }
    for (const raw of want) {
      const spec = this.rearmed(raw)
      if (this.open.has(spec.key) || this.done.has(spec.key)) continue
      if (!spec.unclear) await this.ask(spec)
      else {
        const known = this.framedBy.get(raw.key)
        if (known) await this.ask({ ...known, key: spec.key })
        else this.frame(raw)
      }
    }
    await this.retryAsks(keys, snap, now)
    this.save()
  }

  /**
   * Una pregunta que no queda clara la formula el asistente antes de mandarla (una vez por pregunta; la que vuelve
   * con `:again-` usa la misma). Corre aparte, sin frenar la sincronización: sale cuando contesta, si la card la
   * sigue esperando. Si falla, sale como estaba.
   */
  private frame(raw: AskSpec): void {
    if (this.framing.has(raw.key)) return
    this.framing.add(raw.key)
    void (async () => {
      const reply = await this.assistant(framePrompt(raw))
      this.opts.log(
        `${raw.kind} de ${raw.ref}: formulada por el asistente (${reply.ok ? 'ok' : reply.reason})`,
      )
      const spec = framed(raw, reply)
      this.framedBy.set(raw.key, spec)
      const key = this.rearmed(raw).key
      if (!this.wanted.has(raw.key) || this.open.has(key) || this.done.has(key) || !this.link.up)
        return
      await this.ask({ ...spec, key })
    })()
      .catch((e) => this.opts.log(`formular: ${(e as Error).message}`))
      .finally(() => this.framing.delete(raw.key))
  }

  private async assistant(prompt: string): Promise<AssistReply> {
    if (!this.opts.assist) return { ok: false, reason: 'sin asistente' }
    return this.opts.assist(prompt).catch((e) => ({ ok: false, reason: (e as Error).message }))
  }

  /** La pregunta con la key con que vuelve, si se retiró antes con su card esperando todavía. */
  private rearmed(spec: AskSpec): AskSpec {
    const at = this.rearm.get(spec.key)
    return at === undefined ? spec : { ...spec, key: `${spec.key}:again-${at}` }
  }

  /** Las que esperan al runner: se olvidan si la card ya no espera esa decisión, vuelven cuando toca. */
  private async retryAsks(keys: Set<string>, snap: Snapshot, now: number): Promise<void> {
    for (const [base, r] of [...this.retry]) {
      if (!keys.has(base)) this.retry.delete(base)
      else if (retryDue(r, snap, now)) {
        this.retry.delete(base)
        await this.ask(r.spec)
      }
    }
  }

  private async ask(raw: AskSpec): Promise<void> {
    // con ask_lane, la ventana confirma el merge; se decide al crearla, no al contestarla
    const spec = raw.confirms ? { ...raw, confirm_in_ask: confirmsInAsk(this.link.features) } : raw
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
    if (plan.do === 'ask') return this.ask(plan.spec)
    if (plan.do === 'assist') {
      // lo escrito no se loguea: sólo de qué pregunta es y qué salió
      const reply = await this.assistant(readPrompt(plan.from, plan.text, plan.before))
      const next = planFromRead(plan.from, plan.text, reply, plan.before, Date.now())
      this.opts.log(
        `asistente con la respuesta a ${plan.from.kind} de ${plan.from.ref}: ${reply.ok ? next.do : reply.reason}`,
      )
      return this.execute(next, from)
    }
    if (plan.do === 'nothing') return
    // «Lo veo después» no contesta: la pregunta vuelve, ahora en «pueden esperar» (`lane: later`). Con el runner
    // caído no se vuelve a crear: espera a que conteste, como una que falló (T661)
    if (plan.do === 'later') {
      const spec: AskSpec = {
        ...from,
        lane: 'later',
        key: `${from.key.replace(/:later-\d+$/, '')}:later-${Date.now()}`,
      }
      if (!this.down) return this.ask(spec)
      this.retry.set(baseOf(from.key), { spec, at: Date.now() })
      this.save()
      this.opts.log(`${from.kind} de ${from.ref}: «después» vuelve cuando el runner conteste`)
      return
    }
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
    const n = noticeFor(plan.action, plan.ref, result, plan.by)
    this.opts.log(
      `${plan.action} ${plan.ref}: ${result.ok ? 'ok' : `falló (${result.status ?? 'sin respuesta'})`}`,
    )
    await this.link
      .notice({
        title: n.title,
        tone: n.tone,
        key: `iaflow:${plan.action}:${plan.ref}`,
        ...(result.ok ? {} : { detail: result.message.slice(0, 600) }),
      })
      .catch(() => {})
    // el runner no contestó o falló él (5xx): la decisión no se pierde, vuelve a preguntarse cuando
    // el runner conteste, diciendo qué pasó (`retryDue`, T656)
    if (!result.ok && (result.status === undefined || result.status >= 500)) {
      const at = Date.now()
      const key = `${from.key.replace(/:again-\d+$/, '')}:again-${at}`
      this.retry.set(baseOf(from.key), {
        spec: { ...from, key, detail: retryDetail(from, result) },
        at,
      })
      this.save()
      this.opts.log(`${from.kind} de ${from.ref}: vuelve cuando el runner conteste`)
    }
    this.opts.afterAction()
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
      for (const [k, v] of Object.entries(open ?? {})) if (v?.id && v.spec) this.open.set(k, v)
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
      }
      writeFileSync(`${p}.tmp`, JSON.stringify(body), { mode: 0o600 })
      renameSync(`${p}.tmp`, p)
    } catch {}
  }
}
