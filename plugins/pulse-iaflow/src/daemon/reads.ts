/**
 * Lo que Julián escribió y todavía no se leyó (pulse-term/T1479): queda guardado hasta que el asistente lo lea. Si no
 * está, se reintenta a 1, 5 y 15 minutos y después cada hora, hasta 24 h; ahí la pregunta vuelve con su texto. Un solo
 * temporizador, para la próxima que toque: sin nada pendiente no hay ninguno.
 */
import type { AskSpec, Plan, Turn } from '../pulse/asks.js'
import {
  type Assistant,
  type AssistReply,
  answered,
  answerPrompt,
  planFromRead,
  readPrompt,
  unread,
} from '../pulse/assist.js'

const MIN = 60_000
const DELAYS = [1 * MIN, 5 * MIN, 15 * MIN]
const EVERY = 60 * MIN
const LIMIT_H = 24

export type Pending = {
  text: string
  from: AskSpec
  turns: Turn[]
  since: number
  tries: number
  next: number
}

/** Cuándo se reintenta tras `tries` intentos fallidos; `undefined`, ya no. */
export function nextTry(p: Pick<Pending, 'since'>, tries: number, now: number): number | undefined {
  const at = now + (DELAYS[tries - 1] ?? EVERY)
  return at - p.since > LIMIT_H * 60 * MIN ? undefined : at
}

export class Reads {
  private map = new Map<string, Pending>()
  private reading = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(
    private readonly opts: {
      assist?: Assistant
      save: () => void
      /** Hace lo que salió de leerlo. */
      done: (plan: Plan, from: AskSpec) => Promise<void>
      /** No se pudo leer la primera vez: lo escrito quedó guardado. */
      kept: (p: Pending, reason: string) => void
      log: (msg: string) => void
      /** Si la pregunta de `key` se puede hacer o atender ahora: si no, se lee cuando vuelva. */
      ready: (key: string) => boolean
    },
  ) {}

  /** Lo que se guarda en `asks.json`. */
  get saved(): Record<string, Pending> {
    return Object.fromEntries(this.map)
  }

  load(raw: unknown, id: (key: string) => string): void {
    for (const [k, p] of Object.entries((raw ?? {}) as Record<string, Pending>))
      if (p?.from && typeof p.text === 'string' && typeof p.since === 'number')
        this.map.set(id(k), p)
  }

  has(key: string): boolean {
    return this.map.has(key)
  }

  /** Guarda lo escrito en la pregunta base `key` y lo lee. */
  add(key: string, p: Pick<Pending, 'text' | 'from' | 'turns'>, now = Date.now()): Promise<void> {
    this.map.set(key, { ...p, since: now, tries: 0, next: now })
    this.opts.save()
    return this.read(key)
  }

  /** Olvida las que ya no esperan (la card avanzó por otro lado) y las devuelve. */
  drop(alive: (key: string) => boolean): Pending[] {
    const gone = [...this.map].filter(([k]) => !alive(k))
    for (const [k] of gone) this.map.delete(k)
    return gone.map(([, p]) => p)
  }

  /** Lee las que ya toca y deja el temporizador para la próxima. */
  async due(now = Date.now()): Promise<void> {
    await Promise.all(
      [...this.map]
        .filter(([k, p]) => p.next <= now && this.opts.ready(k))
        .map(([k]) => this.read(k, now)),
    )
    this.arm()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // la que no está lista la despierta la sincronización, no el temporizador
    const next = [...this.map]
      .filter(([k]) => !this.reading.has(k) && this.opts.ready(k))
      .map(([, p]) => p.next)
    if (this.stopped || !next.length) return
    this.timer = setTimeout(() => void this.due(), Math.max(0, Math.min(...next) - Date.now()))
    this.timer.unref?.()
  }

  private async read(key: string, at?: number): Promise<void> {
    const p = this.map.get(key)
    if (!p || this.reading.has(key) || !this.opts.ready(key)) return
    this.reading.add(key)
    try {
      const r = await this.ask(p, at)
      const now = at ?? Date.now()
      // mientras leía, la card avanzó o el daemon se está yendo: al volver lo lee otra vez
      if (this.map.get(key) !== p || this.stopped) return
      if ('plan' in r) {
        this.opts.log(`lo escrito en ${p.from.kind} de ${p.from.ref}: leído, ${r.plan.do}`)
        return await this.finish(key, p, r.plan)
      }
      this.opts.log(`lo escrito en ${p.from.kind} de ${p.from.ref}: sin leer (${r.reason})`)
      p.tries++
      const next = nextTry(p, p.tries, now)
      if (next === undefined) {
        const spec = unread(p.from, p.text, r.reason, LIMIT_H, p.turns, now)
        return await this.finish(key, p, { do: 'ask', spec })
      }
      p.next = next
      this.opts.save()
      if (p.tries === 1) this.opts.kept(p, r.reason)
    } finally {
      this.reading.delete(key)
      this.arm()
    }
  }

  /**
   * Se suelta antes de hacerlo: lo escrito corre como mucho una vez. Lo que sigue queda guardado en el mismo paso, sin
   * soltar el hilo: `done` anota la pregunta que falta hacer o la acción que corre antes de esperar nada.
   */
  private async finish(key: string, p: Pending, plan: Plan): Promise<void> {
    this.map.delete(key)
    const done = this.opts.done(plan, p.from)
    this.opts.save()
    await done
  }

  private async ask(p: Pending, at?: number): Promise<{ plan: Plan } | { reason: string }> {
    // decidir es una vuelta: sin nada que leer
    const read = await this.call(readPrompt(p.from, p.text, p.turns), 1)
    if (!read.ok) return read
    const plan = planFromRead(p.from, p.text, read, p.turns, at ?? Date.now())
    if (!plan) return { reason: 'no contestó lo que se le pidió' }
    if (plan.do !== 'answer') return { plan }
    const said = await this.call(answerPrompt(p.from, p.text, p.turns))
    if (!said.ok) return said
    if (!said.text.trim()) return { reason: 'no contestó nada' }
    const spec = answered(p.from, p.text, said.text, p.turns, at ?? Date.now())
    return { plan: { do: 'ask', spec } }
  }

  private async call(prompt: string, rounds?: number): Promise<AssistReply> {
    if (!this.opts.assist) return { ok: false, reason: 'no está' }
    return this.opts
      .assist(prompt, rounds)
      .catch((e) => ({ ok: false, reason: (e as Error).message }))
  }
}
