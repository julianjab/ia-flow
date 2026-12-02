/**
 * Lo que pulse-iaflowd mantiene en pulse-termd: las preguntas abiertas (una por decisión que espera
 * a Julián; se retiran solas cuando la card deja de esperar), lo que pasa al contestarlas (corre la
 * acción en el runner y deja un `notice` con lo que pasó) y los indicadores de la custodia. Guarda
 * en `asks.json` qué pregunta es de qué card, para entender una respuesta que llega tras un reinicio.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

import type { Snapshot } from '../model/snapshot.js'
import {
  type AskSpec,
  askRequest,
  confirmsInAsk,
  desiredAsks,
  noticeFor,
  OWNER,
  type Plan,
  type PrFacts,
  planFor,
} from '../pulse/asks.js'
import { annotation, target } from '../pulse/custodia.js'
import type { AskEvent, PulseLink } from '../pulse/link.js'

type Open = { id: string; spec: AskSpec; handled?: boolean }

export type ActionRunner = (
  ref: string,
  action: string,
  comment?: string,
) => Promise<{ ok: boolean; message: string }>

export class PulseSync {
  private open = new Map<string, Open>()
  private custodia: { pane: string; custodia: boolean } | null = null
  private lastMeta = ''

  constructor(
    private readonly link: PulseLink,
    private readonly opts: {
      asksPath: string | null
      enabled: () => boolean
      group: () => string
      runAction: ActionRunner
      prFacts: (ref: string) => Promise<PrFacts | undefined>
      afterAction: () => void
      log: (msg: string) => void
    },
  ) {
    this.load()
  }

  /** Pone al día preguntas e indicadores con lo que se sabe del runner. */
  async sync(snap: Snapshot, now = Date.now()): Promise<void> {
    if (!this.link.up) return
    await this.annotate(snap, now).catch((e) => this.opts.log(`annotate: ${(e as Error).message}`))
    if (this.opts.enabled())
      await this.syncAsks(snap).catch((e) => this.opts.log(`asks: ${(e as Error).message}`))
  }

  private async annotate(snap: Snapshot, now: number): Promise<void> {
    const panes = await this.link.panes()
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
    const key = JSON.stringify({
      ...meta,
      summary: (meta.summary as any)?.text ?? null,
      pane: next.pane,
    })
    if (key === this.lastMeta) return
    this.lastMeta = key
    await this.link.annotate(next.pane, meta)
  }

  private async syncAsks(snap: Snapshot): Promise<void> {
    const prFacts: Record<string, PrFacts> = {}
    for (const c of snap.cards) {
      if (c.kind !== 'merge') continue
      const f = await this.opts.prFacts(c.ref).catch(() => undefined)
      if (f) prFacts[c.ref] = f
    }
    const want = desiredAsks(snap, prFacts)
    const keys = new Set(want.map((s) => s.key))
    // las que ya no hacen falta (la card avanzó por otro lado): se retiran; las de seguimiento,
    // mientras su card siga esperando
    for (const [key, o] of this.open) {
      const base = key.replace(/:(changes|confirm|text)$/, '')
      if (keys.has(key) || keys.has(base)) continue
      if (!o.handled) {
        await this.link.unask(o.id).catch(() => {})
        this.opts.log(`retirada ${o.spec.kind} de ${o.spec.ref}`)
      }
      this.open.delete(key)
    }
    for (const spec of want) if (!this.open.has(spec.key)) await this.ask(spec)
    this.save()
  }

  private async ask(spec: AskSpec): Promise<void> {
    const ask = await this.link.ask(askRequest(spec))
    this.open.set(spec.key, { id: ask.id, spec })
    this.opts.log(`pregunta ${spec.kind} de ${spec.ref} (${ask.id})`)
    if (ask.state === 'answered' && ask.answer) await this.onAsk(ask)
  }

  /** Una pregunta cambió en pulse-termd: si es nuestra y la contestaron, se hace lo que dijo. */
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
    this.save()
    const confirmInAsk = confirmsInAsk(this.link.features)
    const plan = planFor(o.spec, ask.answer, { confirmInAsk })
    this.opts.log(
      `respuesta a ${o.spec.kind} de ${o.spec.ref} por ${ask.answer.by ?? '?'}: ${plan.do}`,
    )
    await this.execute(plan)
  }

  private async execute(plan: Plan): Promise<void> {
    if (plan.do === 'ask') return this.ask(plan.spec).then(() => this.save())
    if (plan.do === 'nothing') return
    let result: { ok: boolean; message: string }
    try {
      result = await this.opts.runAction(plan.ref, plan.action, plan.comment)
    } catch (err) {
      result = { ok: false, message: (err as Error).message }
    }
    const n = noticeFor(plan.action, plan.ref, result)
    this.opts.log(`${plan.action} ${plan.ref}: ${result.ok ? 'ok' : 'falló'}`)
    await this.link
      .notice({
        title: n.title,
        tone: n.tone,
        key: `iaflow:${plan.action}:${plan.ref}`,
        ...(result.ok ? {} : { detail: result.message.slice(0, 600) }),
      })
      .catch(() => {})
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
      const raw = JSON.parse(readFileSync(p, 'utf8')) as Record<string, Open>
      for (const [k, v] of Object.entries(raw)) if (v?.id && v.spec) this.open.set(k, v)
    } catch {}
  }

  private save(): void {
    const p = this.opts.asksPath
    if (!p) return
    try {
      writeFileSync(`${p}.tmp`, JSON.stringify(Object.fromEntries(this.open)), { mode: 0o600 })
      renameSync(`${p}.tmp`, p)
    } catch {}
  }
}
