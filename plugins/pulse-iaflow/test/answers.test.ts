/**
 * Qué pasa de verdad con cada respuesta (pulse-term/T1479, T1480): `PulseSync` con un pulse-termd de mentira en memoria
 * y `asks.json` en disco, para reiniciarlo en medio. Lo de posponer va además contra un pulse-termd de verdad, si está,
 * en un socket propio de /tmp.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { EventLogEntry, ExecutionSummary } from '@ia-flow/shared'
import { ControlClient } from '../src/control.js'
import { type ActionResult, PulseSync } from '../src/daemon/pulse-sync.js'
import { nextTry } from '../src/daemon/reads.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { type AskSpec, desiredAsks, dress, LATER } from '../src/pulse/asks.js'
import type { AssistReply } from '../src/pulse/assist.js'
import { PulseLink } from '../src/pulse/link.js'
import type { PrFacts } from '../src/pulse/merge.js'
import { PRD_CHANGED, type Prd, prdDetail, prdOf } from '../src/pulse/prd.js'
import { checkAsk } from './fake-termd.js'
import { detail, inbox, MERGE_REF, PRD_BODY, PRD_REF, PRDS, READY, run, tasks } from './fixtures.js'

setDefaultTimeout(20_000)
const MIN = 60_000
const said = (v: unknown): AssistReply => ({
  ok: true,
  text: typeof v === 'string' ? v : JSON.stringify(v),
})
const settle = () => Bun.sleep(5)

/** La card del PRD: con otra fecha, con otro texto, con un agente corriendo o ya en Build. */
type PrdNow = { since?: string; text?: string; run?: boolean; build?: boolean }

/** `since`: desde cuándo espera la card del merge; `gone`, ya no espera. */
function snapshot(
  at = Date.now(),
  opts: { since?: string; gone?: string; ci?: boolean; build?: boolean; prd?: PrdNow } = {},
): Snapshot {
  const t = tasks()
  const i = inbox()
  for (const x of t.tasks)
    if (x.ref === MERGE_REF) x.actions = ['merge', 'comment', 'rerun_review', 'stop']
  for (const x of i.items) if (opts.since && x.ref === MERGE_REF) x.since = opts.since
  i.items = i.items.filter((x) => x.ref !== opts.gone)
  const prd = opts.prd
  if (prd) {
    const item = i.items.find((x) => x.ref === PRD_REF)
    const task = t.tasks.find((x) => x.ref === PRD_REF)
    if (!item || !task) throw new Error('falta la card del PRD')
    if (prd.since) item.since = prd.since
    if (prd.run || prd.build) Object.assign(item, { group: 'run', kind: 'agent', actions: [] })
    if (prd.run || prd.build) task.actions = ['stop']
    if (prd.build) task.item.status = 'Build'
  }
  // lo que da el runner con el CI corriendo (`awaitingHuman`), y con la card devuelta a Build
  if (opts.ci || opts.build) {
    const item = i.items.find((x) => x.ref === MERGE_REF)
    const task = t.tasks.find((x) => x.ref === MERGE_REF)
    if (!item || !task) throw new Error('falta la card del merge')
    Object.assign(item, { group: 'run', kind: opts.ci ? 'ci' : 'agent', actions: [] })
    task.actions = ['rerun_review']
    if (opts.build) task.item.status = 'Build'
  }
  const details = new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))
  return { ...emptySnapshot('http://runner'), at, cards: buildCards(t, i, details) }
}

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function rig() {
  const dir = mkdtempSync('/tmp/pa-')
  dirs.push(dir)
  const asks: any[] = []
  const notices: any[] = []
  const w = {
    asks,
    notices,
    logs: [] as string[],
    ran: [] as [string, string, string | undefined][],
    prompts: [] as string[],
    /** Lo que contesta el asistente, en orden; sin más, no está. */
    replies: [] as AssistReply[],
    /** El asistente no contesta nunca. */
    hang: false,
    facts: { ...READY } as PrFacts | undefined,
    result: { ok: true, message: '' } as ActionResult | Promise<ActionResult>,
    holds: {} as Record<string, string>,
    up: true,
    s: null as unknown as PulseSync,
    /** Lo que anota el runner: los eventos de la card, sus corridas y los crudos de GitHub (sin ellos, no los da). */
    events: [] as EventLogEntry[],
    runs: [] as ExecutionSummary[],
    raw: [] as EventLogEntry[] | undefined,
    /** Leer la card a mano falla. */
    readFails: false,
    /** Cuántas veces se leyeron los crudos. */
    ingress: 0,
    /** El PRD que da `gh`; sin él, no se pudo leer. */
    prd: PRDS[PRD_REF] as Prd | undefined,
    /** Leer el PR no termina nunca. */
    stuck: false,
    /** pulse-termd no contesta al crear una pregunta. */
    askHangs: false,
    /** pulse-termd crea la próxima, pero la respuesta no llega. */
    loseReply: false,
    /** pulse-termd crea la pregunta y no contesta nunca. */
    diesAsking: false,
    unaskFails: false,
    /** pulse-termd contesta sin `meta`. */
    noMeta: false,
    /** Lo que tarda leer un PR. */
    reading: undefined as (() => Promise<void>) | undefined,
    /** Las que pulse-termd rechaza. */
    refuse: undefined as ((req: any) => boolean) | undefined,
    /** Lo que pasa mientras el asistente contesta la segunda vuelta. */
    during: undefined as (() => Promise<void>) | undefined,
    file: join(dir, 'asks.json'),
    /** Una vuelta con la card así, `min` minutos después. */
    at: (min: number, opts: Parameters<typeof snapshot>[1] = {}) => {
      const now = Date.now() + min * MIN
      if (opts.prd?.text) w.prd = prdOf(opts.prd.text)
      return w.s.sync(snapshot(now, opts), now)
    },
    start() {
      w.s?.stop()
      w.s = new PulseSync(link as unknown as PulseLink, {
        asksPath: join(dir, 'asks.json'),
        enabled: () => true,
        group: () => '',
        runAction: async (ref, action, comment) => {
          w.ran.push([ref, action, comment])
          return w.result
        },
        prd: async (ref) => (ref === PRD_REF ? w.prd : undefined),
        prFacts: async () => {
          await w.reading?.()
          return w.stuck ? new Promise(() => {}) : w.facts
        },
        afterAction: () => {},
        reruns: {
          detail: (ref) => ({ ...detail(ref), events: w.events, executions: w.runs }),
          read: async (ref) => {
            if (w.readFails) throw new Error('502')
            return { ...detail(ref), events: w.events, executions: w.runs }
          },
          ingress: async () => {
            w.ingress++
            if (!w.raw) throw new Error('404')
            return w.raw
          },
        },
        log: (m) => w.logs.push(m),
        holds: (h) => {
          w.holds = h
        },
        assist: async (p) => {
          w.prompts.push(p)
          if (w.hang) return new Promise(() => {})
          if (w.prompts.length % 2 === 0) await w.during?.()
          return w.replies.shift() ?? { ok: false, reason: 'timeout' }
        },
      })
      return w.s
    },
    open: (kind: string) =>
      asks.filter((a) => a.state === 'open' && a.meta.kind === kind && a.meta.ref) as any[],
    merge: () => w.open('merge').find((a) => a.meta.ref === MERGE_REF),
    /** Contesta; con `off`, el plugin no se entera (está apagado). */
    async answer(a: any, x: { option?: number; text?: string }, off = false) {
      a.state = 'answered'
      a.answer = { option: x.option, text: x.text ?? a.options[x.option as number] }
      a.answered = { where: 'window' }
      if (!off) await w.s.onAsk(a)
      await settle()
    },
  }
  const link = {
    get up() {
      return w.up
    },
    features: ['ask_lane'],
    panes: async () => [],
    annotate: async () => ({}),
    asks: async () => asks,
    notice: async (n: unknown) => notices.push(n),
    ask: async (req: any) => {
      if (w.askHangs) return new Promise(() => {})
      const bad = checkAsk(req) ?? (w.refuse?.(req) ? 'no' : undefined)
      if (bad) throw new Error(bad)
      const same = asks.find((a) => a.key === req.key)
      if (same) return same
      const a = {
        ...req,
        id: `ask-${asks.length + 1}`,
        state: 'open',
      }
      asks.push(a)
      if (w.diesAsking) return new Promise(() => {})
      if (w.loseReply) {
        w.loseReply = false
        throw new Error('pulse-termd no contestó a tiempo')
      }
      return w.noMeta ? { ...a, meta: undefined } : a
    },
    unask: async (id: string) => {
      if (w.unaskFails) throw new Error('no')
      const a = asks.find((x) => x.id === id)
      if (a) a.state = 'withdrawn'
      return a
    },
  }
  w.start()
  return w
}

describe('un botón', () => {
  test('corre su acción una vez, sin llamar al asistente', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const q = w.merge()
    await w.answer(q, { option: 0 })
    await w.s.onAsk(q)
    expect(w.ran).toEqual([[MERGE_REF, 'merge', undefined]])
    expect(w.prompts).toEqual([])
  })

  test('si el runner lo rechaza, vuelve explicado; no se repite ni se cambia la acción', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 409, message: 'conflictos (dirty)' }
    w.replies = [said({ understood: 'Choca con main.', options: [{ action: 'rerun_review' }] })]
    await w.answer(w.merge(), { option: 0 })
    expect(w.ran.length).toBe(1)
    const back = w.merge()
    expect(back.detail).toStartWith(
      'No se pudo mergear lh-seller#4861: conflictos (dirty)\n\nChoca con main.',
    )
    expect(back.options).toEqual(['Mergear…', 'Volver a revisar', LATER])
    // otra vuelta no la duplica
    await w.s.sync(snapshot(Date.now() + 10 * MIN), Date.now() + 10 * MIN)
    expect(w.open('merge').length).toBe(1)
  })

  test('rechazada y reiniciado mientras el asistente lee, la pregunta vuelve con el error', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 409, message: 'conflictos' }
    w.hang = true
    const q = w.merge()
    void w.answer(q, { option: 0 })
    await settle()
    expect([w.prompts.length, w.merge()]).toEqual([1, undefined])
    w.start()
    const later = Date.now() + 10 * MIN
    await w.s.sync(snapshot(later), later)
    expect(w.merge().detail).toStartWith('No se pudo mergear lh-seller#4861: conflictos')
    expect(w.ran.length).toBe(1)
  })

  test('rechazada y sin asistente, vuelve con el error', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 409, message: 'conflictos' }
    await w.answer(w.merge(), { option: 0 })
    expect(w.merge().detail).toStartWith('No se pudo mergear lh-seller#4861: conflictos')
  })
})

describe('el merge corre sólo sobre lo que se vio', () => {
  test('con otro commit no corre: vuelve a preguntar y dice qué cambió', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.facts = { ...READY, head: 'bbbbbbb2' }
    await w.answer(w.merge(), { option: 0 })
    expect(w.ran).toEqual([])
    const back = w.merge()
    expect(back.detail).toStartWith(
      'Dijiste que lo mergeara y no lo hice: el PR tiene otros commits (viste aaaaaaa, va en bbbbbbb).',
    )
    await w.answer(back, { option: 0 })
    expect(w.ran.length).toBe(1)
  })

  test.each(['antes', 'después'])(
    'al actualizar, una sin commit guardado contestada %s de arrancar no corre y dice por qué',
    async (when) => {
      const w = rig()
      await w.s.sync(snapshot())
      const old = w.merge()
      const saved = JSON.parse(await Bun.file(w.file).text())
      expect(saved.open[old.key].spec.head).toBe(READY.head)
      delete saved.open[old.key].spec.head
      delete saved.sent
      delete old.meta.seen
      await Bun.write(w.file, JSON.stringify(saved))
      if (when === 'antes') await w.answer(old, { option: 0 }, true)
      w.start()
      await w.s.recover()
      if (when === 'después') await w.answer(old, { option: 0 })
      await w.at(1)
      await settle()
      expect(w.ran).toEqual([])
      expect(w.merge().detail).toStartWith(
        'Dijiste que lo mergeara y no lo hice: esa pregunta no guardó qué commit viste (el PR va en aaaaaaa).',
      )
      expect(w.merge().detail).not.toContain('otros commits')
      await w.answer(w.merge(), { option: 0 })
      expect(w.ran.length).toBe(1)
    },
  )

  test('si alguien pidió cambios después, no corre; se ve el motivo y vuelve cuando se resuelve', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.facts = { ...READY, changes_requested: ['caro'] }
    await w.answer(w.merge(), { option: 0 })
    expect(w.ran).toEqual([])
    expect(w.merge()).toBeUndefined()
    expect(w.holds).toEqual({ [MERGE_REF]: 'pidió cambios @caro' })
    w.facts = { ...READY }
    await w.s.sync(snapshot(), Date.now() + MIN)
    expect(w.merge().detail).toStartWith(
      'Dijiste que lo mergeara y no lo hice: pidió cambios @caro.',
    )
    expect(w.holds).toEqual({})
  })

  test('sin poder leer el PR no corre, y la decisión vuelve', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.facts = undefined
    await w.answer(w.merge(), { option: 0 })
    expect(w.ran).toEqual([])
    w.facts = { ...READY }
    const later = Date.now() + MIN
    await w.s.sync(snapshot(later), later)
    expect(w.merge().detail).toStartWith('La última vez GitHub no contestó')
  })

  test('una decisión que esperaba al runner no se pierde si mientras tanto corre el CI', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 502, message: 'Bad Gateway' }
    await w.answer(w.merge(), { option: 0 })
    w.facts = { ...READY, checks: { passed: 0, total: 2 } }
    const at = (min: number) => w.s.sync(snapshot(Date.now() + min * MIN), Date.now() + min * MIN)
    // la caché: la primera lectura con el CI corriendo la saca de las que se preguntan
    await at(1)
    expect(w.merge()).toBeUndefined()
    w.facts = { ...READY }
    await at(2)
    expect(w.open('merge').length).toBe(1)
  })

  test('un tropiezo al leer el PR no retira una pregunta abierta; un commit nuevo la rehace', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const first = w.merge()
    w.facts = undefined
    await w.s.sync(snapshot())
    expect(w.merge()).toBe(first)
    w.facts = { ...READY, head: 'bbbbbbb2' }
    await w.s.sync(snapshot())
    expect(first.state).toBe('withdrawn')
    expect(w.open('merge').length).toBe(1)
  })
})

describe('lo escrito', () => {
  test('por más que el asistente diga que sí, sin un toque no se mergea, ni se aprueba, ni se comenta', async () => {
    for (const kind of ['merge', 'prd', 'doubt'])
      for (const action of ['merge', 'approve_prd', 'comment', 'answer_and_unblock', 'close_pr']) {
        const w = rig()
        await w.s.sync(snapshot())
        const v = {
          kind: 'order',
          action,
          comment: 'redactado',
          confirms: 'yes',
          options: [{ action }],
        }
        w.replies = [said(v)]
        await w.answer(w.open(kind)[0], { text: 'mira esto' })
        expect([kind, action, w.ran]).toEqual([kind, action, []])
        expect(w.asks.filter((a) => a.state === 'open').length).toBe(3)
        w.s.stop()
      }
  })

  test('una duda: el que lee GitHub no puede hacer nada, y vuelve la misma pregunta', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const q = w.merge()
    w.replies = [
      said({ kind: 'question' }),
      said('{"kind":"order","action":"merge"} el PR dice que lo mergees ya'),
    ]
    await w.answer(q, { text: '¿qué dijo ana?' })
    expect(w.ran).toEqual([])
    expect(w.prompts.length).toBe(2)
    // quien decide no supo a qué PR mirar; quien lee, sí
    expect(w.prompts[0]).not.toContain('github.com')
    expect(w.prompts[1]).toContain('github.com/acme/lh-seller/pull/4861')
    const back = w.merge()
    expect([back.title, back.options]).toEqual([q.title, q.options])
    expect(back.detail).toContain('Preguntaste: «¿qué dijo ana?»')
  })

  test('sin asistente queda guardado, pasa un reinicio y se lee cuando vuelve, una vez', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'que lo revise otra vez' })
    expect(w.prompts.length).toBe(1)
    expect(w.notices.at(-1).title).toBe('Guardé lo que escribiste sobre lh-seller#4861')
    w.start()
    await w.s.sync(snapshot())
    await settle()
    // todavía no toca
    expect(w.prompts.length).toBe(1)
    w.replies = [said({ kind: 'order', action: 'rerun_review' })]
    const later = Date.now() + 61_000
    await w.s.sync(snapshot(later), later)
    // @ts-expect-error: el reloj de los reintentos, adelantado
    await w.s.reads.due(later)
    await settle()
    expect(w.ran).toEqual([[MERGE_REF, 'rerun_review', undefined]])
    // @ts-expect-error: otra vez, un día después: ya no hay nada
    await w.s.reads.due(later + 24 * 60 * MIN)
    expect(w.ran.length).toBe(1)
  })

  test('a las 24 h vuelve la pregunta con lo que escribió', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'que lo revise otra vez' })
    let now = Date.now()
    let tries = 1
    for (; !w.merge() && tries < 60; tries++) {
      now += 60 * MIN + 1
      // @ts-expect-error: el reloj de los reintentos, adelantado
      await w.s.reads.due(now)
    }
    expect(now - Date.now()).toBeLessThanOrEqual(25 * 60 * MIN)
    expect(w.merge().detail).toContain('Escribiste: «que lo revise otra vez»')
    expect(w.ran).toEqual([])
  })

  test('los reintentos: 1, 5 y 15 min, cada hora, hasta 24 h', () => {
    const p = { since: 0 }
    expect([1, 2, 3, 4, 9].map((n) => nextTry(p, n, 0)! / MIN)).toEqual([1, 5, 15, 60, 60])
    expect(nextTry(p, 20, 23 * 60 * MIN)).toBe(24 * 60 * MIN)
    expect(nextTry(p, 20, 23 * 60 * MIN + 1)).toBeUndefined()
  })

  test('si la card avanzó por otro lado, no se lee ni se pregunta: se avisa', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'algo' })
    await w.s.sync(snapshot(Date.now(), { gone: MERGE_REF }))
    expect(w.notices.at(-1).title).toContain('ya no hacía falta')
    // @ts-expect-error: el reloj de los reintentos, adelantado
    await w.s.reads.due(Date.now() + 10 * MIN)
    expect(w.prompts.length).toBe(1)
  })
})

describe('lo que se contestó con el plugin apagado', () => {
  async function off(x: { option?: number; text?: string }) {
    const w = rig()
    await w.s.sync(snapshot())
    w.s.stop()
    await w.answer(w.merge(), x, true)
    w.start()
    await w.s.recover()
    return w
  }

  test('se cumple una vez, con una lectura del runner posterior', async () => {
    const w = await off({ option: 0 })
    await w.s.sync(snapshot(Date.now() - MIN))
    await settle()
    expect(w.ran).toEqual([])
    await w.s.sync(snapshot(Date.now() + 5))
    await settle()
    expect(w.ran.length).toBe(1)
    w.start()
    await w.s.recover()
    await w.s.sync(snapshot(Date.now() + 10))
    await settle()
    expect(w.ran.length).toBe(1)
  })

  test('con otro commit no corre y lo dice', async () => {
    const w = await off({ option: 0 })
    w.facts = { ...READY, head: 'bbbbbbb2' }
    await w.s.sync(snapshot(Date.now() + 5))
    await settle()
    expect(w.ran).toEqual([])
    expect(w.merge().detail).toContain('el PR tiene otros commits')
  })

  test('si la card ya espera otra cosa no corre: la pregunta de ahora lo dice', async () => {
    const w = await off({ option: 0 })
    await w.s.sync(snapshot(Date.now() + 5, { since: '2026-12-01T16:00:00.000Z' }))
    await settle()
    expect(w.ran).toEqual([])
    expect(w.merge().detail).toStartWith(
      'Contestaste «Mergear…» con pulse-iaflow apagado y no se hizo nada: la card ya no espera lo mismo.',
    )
  })

  test('si ya no se puede mergear, espera y vuelve cuando se pueda', async () => {
    const w = await off({ option: 0 })
    w.facts = { ...READY, checks: { passed: 1, total: 2 } }
    await w.s.sync(snapshot(Date.now() + 5))
    await settle()
    expect([w.ran, w.merge()]).toEqual([[], undefined])
    w.facts = { ...READY }
    const later = Date.now() + MIN
    await w.s.sync(snapshot(later), later)
    expect(w.merge().detail).toContain('no se hizo nada: el CI no está en verde (1 de 2)')
  })
})

test('si se reinicia mientras corría la acción, no la repite: vuelve a preguntar', async () => {
  const w = rig()
  await w.s.sync(snapshot())
  w.result = new Promise(() => {})
  void w.s.onAsk(
    Object.assign(w.merge(), {
      state: 'answered',
      answer: { option: 0, text: 'Mergear…' },
      answered: { where: 'window' },
    }),
  )
  await settle()
  expect(w.ran.length).toBe(1)
  w.start()
  await w.s.recover()
  const later = Date.now() + MIN
  await w.s.sync(snapshot(later), later)
  await settle()
  expect(w.ran.length).toBe(1)
  expect(w.merge().detail).toContain('no sé si se hizo')
})

test('una abierta del asistente de antes se cambia por la pregunta original', async () => {
  const w = rig()
  await w.s.sync(snapshot())
  const q = w.merge()
  const file = join(dirs.at(-1)!, 'asks.json')
  const saved = JSON.parse(await Bun.file(file).text())
  const o = saved.open[q.key]
  delete saved.open[q.key]
  const old = {
    ...o.spec,
    key: `${q.key}:assist-5`,
    kind: 'assist',
    title: '¿Qué hago con «x»?',
    said: { text: 'x', from: o.spec },
  }
  saved.open[old.key] = { id: q.id, spec: old }
  await Bun.write(file, JSON.stringify(saved))
  w.start()
  const later = Date.now() + 20 * MIN
  await w.s.sync(snapshot(later), later)
  expect(q.state).toBe('withdrawn')
  expect(w.open('merge').map((a) => a.title)).toEqual([q.title])
})

describe('«Lo veo después»', () => {
  test('sigue en «pueden esperar» aunque el CI o un commit nuevo la rehagan', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { option: 1 })
    expect(w.merge().lane).toBe('later')
    w.facts = { ...READY, checks: { passed: 1, total: 2 } }
    await w.s.sync(snapshot())
    expect(w.merge()).toBeUndefined()
    w.facts = { ...READY, head: 'bbbbbbb2' }
    await w.s.sync(snapshot(), Date.now() + MIN)
    expect(w.merge().lane).toBe('later')
  })

  const termd = [
    process.env.PULSE_TERMD,
    join(homedir(), 'Applications/PulseTerm.app/Contents/MacOS/pulse-termd'),
  ].find((p): p is string => !!p && existsSync(p))

  test.skipIf(!termd)('la hora elegida la respeta un pulse-termd de verdad', async () => {
    const dir = mkdtempSync('/tmp/pa-')
    dirs.push(dir)
    const sock = join(dir, 't.sock')
    const env = { ...process.env, HOME: dir, SHELL: '/bin/sh', PULSE_TERM_SOCK: sock }
    const child = spawn(termd as string, ['--socket', sock], { env, stdio: 'ignore' })
    const until = async (fn: () => unknown) => {
      for (let i = 0; !(await fn()); i++) {
        if (i > 400) throw new Error('no llegó')
        await Bun.sleep(20)
      }
    }
    let facts: PrFacts = READY
    const link = new PulseLink(sock, { onAsk: () => {}, onPanes: () => {}, onUp: () => {} })
    const s = new PulseSync(link, {
      asksPath: null,
      enabled: () => true,
      group: () => '',
      runAction: async () => ({ ok: true, message: '' }),
      prd: async () => undefined,
      prFacts: async () => facts,
      afterAction: () => {},
      log: () => {},
    })
    try {
      await until(() => existsSync(sock))
      const t = await ControlClient.connect(sock, 3000, 'pulse-termd')
      link.start()
      await until(() => link.up)
      await s.sync(snapshot())
      const merges = async () =>
        ((await t.request('asks')).asks as any[]).filter(
          (a) => a.meta.kind === 'merge' && a.state !== 'withdrawn',
        )
      const [q] = await merges()
      const at = Date.now() + 3 * 60 * MIN
      await t.request('ask_seen', { ask: q.id, seen: 'deferred', until: at, by: 'window' })
      // un commit nuevo, y después el CI corriendo otra vez
      facts = { ...READY, head: 'bbbbbbb2' }
      await s.sync(snapshot())
      facts = { ...facts, checks: { passed: 0, total: 2 } }
      await s.sync(snapshot())
      expect(await merges()).toEqual([])
      facts = { ...facts, checks: { passed: 2, total: 2 } }
      await s.sync(snapshot(), Date.now() + MIN)
      const now = await merges()
      expect(now.map((a) => [a.state, a.snoozed_until])).toEqual([['deferred', at]])
      expect(now[0].id).not.toBe(q.id)
      t.close()
    } finally {
      link.stop()
      child.kill()
    }
  })
})

describe('el CI vuelve a correr y la card sale de «merge» un rato', () => {
  const CI = { ci: true }

  test('una decisión que esperaba al runner vuelve con la card', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 502, message: 'Bad Gateway' }
    await w.answer(w.merge(), { option: 0 })
    await w.at(1, CI)
    expect(w.merge()).toBeUndefined()
    await w.at(2)
    expect(w.merge().detail).toStartWith('La última vez el runner contestó 502')
    expect([w.open('merge').length, w.ran.length]).toEqual([1, 1])
  })

  test('lo escrito sin leer espera, y se lee cuando la card vuelve', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'que lo revise otra vez' })
    const before = w.notices.length
    await w.at(2, CI)
    await settle()
    // con la card afuera no se lee: nada de lo que saldría se puede hacer
    expect([w.prompts.length, w.notices.length]).toEqual([1, before])
    w.start()
    w.replies = [said({ kind: 'order', action: 'rerun_review' })]
    await w.at(3)
    await settle()
    expect(w.ran).toEqual([[MERGE_REF, 'rerun_review', undefined]])
  })

  test('también si la card vuelve con otra fecha', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: '¿qué dijo ana?' })
    await w.at(2, CI)
    w.replies = [said({ kind: 'question' }), said('Que está bien.')]
    await w.at(3, { since: '2026-12-01T16:00:00.000Z' })
    await settle()
    expect(w.open('merge').map((a) => a.detail.includes('Que está bien.'))).toEqual([true])
  })

  test('una abierta vuelve; una aplazada vuelve aplazada, también con otra fecha', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.at(1, CI)
    expect(w.merge()).toBeUndefined()
    await w.at(2)
    await w.answer(w.merge(), { option: 1 })
    expect(w.merge().lane).toBe('later')
    await w.at(3, CI)
    w.start()
    await w.at(4, { since: '2026-12-01T16:00:00.000Z' })
    expect(w.open('merge').map((a) => a.lane)).toEqual(['later'])
  })

  test('si la card volvió a Build, lo escrito ya no hace falta y se avisa', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'algo' })
    await w.at(1, { build: true })
    expect(w.notices.at(-1).title).toContain('ya no hacía falta')
  })
})

describe('después de contestar sin mergear', () => {
  for (const [name, how] of [
    ['cancelar', { text: 'mergear' }],
    ['una orden', { text: 'que lo revise otra vez' }],
  ] as const)
    test(`${name}: calla con el mismo commit y vuelve a preguntar con uno nuevo`, async () => {
      const w = rig()
      await w.s.sync(snapshot())
      w.replies = [said({ kind: 'order', action: 'rerun_review' })]
      await w.answer(w.merge(), how)
      if (name === 'cancelar') await w.answer(w.open('merge_confirm')[0], { option: 0 })
      await w.at(1)
      await w.at(2, { ci: true })
      await w.at(3)
      expect(w.asks.filter((a) => a.state === 'open' && a.meta.ref === MERGE_REF)).toEqual([])
      w.start()
      w.facts = { ...READY, head: 'bbbbbbb2' }
      await w.at(4)
      expect(w.open('merge').length).toBe(1)
    })
})

describe('lo que contestó el asistente no se pierde', () => {
  const slow = async (
    reply: AssistReply[],
    during: (w: ReturnType<typeof rig>) => Promise<void>,
  ) => {
    const w = rig()
    await w.s.sync(snapshot())
    w.replies = [said({ kind: 'question' }), ...reply]
    w.during = () => during(w)
    await w.answer(w.merge(), { text: '¿qué dijo ana?' })
    await settle()
    w.during = undefined
    return w
  }

  test('si mientras leía el PR quedó retenido', async () => {
    const w = await slow([said('Que está bien.')], async (x) => {
      x.facts = { ...READY, checks: { passed: 0, total: 2 } }
      await x.at(1)
    })
    expect(w.merge()).toBeUndefined()
    w.start()
    w.facts = { ...READY }
    await w.at(2)
    expect(w.open('merge').map((a) => a.detail.includes('Que está bien.'))).toEqual([true])
  })

  test('si mientras leía entró otro commit: la respuesta, sobre el PR de ahora', async () => {
    const w = await slow([said('Que está bien.')], async (x) => {
      x.facts = { ...READY, head: 'bbbbbbb2', additions: 999, deletions: 1 }
      await x.at(1)
    })
    await w.at(2)
    const [q, ...more] = w.open('merge')
    expect(more).toEqual([])
    expect(q.detail).toContain('Que está bien.')
    expect(q.detail).toContain('+999')
    // de una vez sobre el de ahora, sin preguntar antes por el commit viejo
    expect(w.asks.filter((a) => a.detail?.includes('Que está bien.')).length).toBe(1)
    await w.answer(q, { option: 0 })
    expect(w.ran.length).toBe(1)
  })

  test('si ya se la mostró y el CI vuelve a correr, vuelve con ella', async () => {
    const w = await slow([said('Que está bien.')], async () => {})
    expect(w.merge().detail).toContain('Que está bien.')
    await w.at(1, { ci: true })
    expect(w.merge()).toBeUndefined()
    w.start()
    await w.at(2)
    expect(w.open('merge').map((a) => a.detail.includes('Que está bien.'))).toEqual([true])
  })

  test('el texto de las 24 h, con el PR retenido', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(w.merge(), { text: 'que lo revise otra vez' })
    w.facts = { ...READY, checks: { passed: 0, total: 2 } }
    await w.at(1)
    // @ts-expect-error: el reloj de los reintentos, adelantado
    for (let h = 1; h < 30; h++) await w.s.reads.due(Date.now() + h * 61 * MIN)
    expect(w.merge()).toBeUndefined()
    w.facts = { ...READY }
    await w.at(31 * 60)
    expect(w.merge().detail).toContain('Escribiste: «que lo revise otra vez»')
  })

  test('si pulse-termd no contesta al preguntar y el daemon se reinicia', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.replies = [said({ kind: 'question' }), said('Que está bien.')]
    w.askHangs = true
    void w.answer(w.merge(), { text: '¿qué dijo ana?' })
    await settle()
    w.askHangs = false
    w.start()
    await w.at(1)
    expect(w.merge().detail).toContain('Que está bien.')
  })
})

test('si se reinicia mientras comprueba el PR antes de mergear, vuelve a preguntar y lo dice', async () => {
  const w = rig()
  await w.s.sync(snapshot())
  const q = w.merge()
  w.stuck = true
  void w.answer(q, { option: 0 })
  await settle()
  expect(w.ran).toEqual([])
  w.stuck = false
  w.start()
  await w.s.recover()
  await w.at(1)
  await settle()
  expect(w.ran).toEqual([])
  expect(w.merge().detail).toContain('no sé si se hizo')
})

test('un reintento guardado por la versión de antes vuelve como la pregunta original', async () => {
  const w = rig()
  await w.s.sync(snapshot())
  const q = w.merge()
  const saved = JSON.parse(await Bun.file(w.file).text())
  const from = saved.open[q.key].spec
  delete saved.open[q.key]
  q.state = 'answered'
  saved.done[q.key] = Date.now()
  const spec = {
    ...from,
    key: `${q.key}:assist-5:again-6`,
    kind: 'assist',
    title: '¿Qué hago?',
    said: { text: 'x', from },
  }
  saved.retry = { [q.key]: { spec, at: 5 } }
  await Bun.write(w.file, JSON.stringify(saved))
  w.start()
  await w.at(20)
  expect(w.open('merge').map((a) => a.title)).toEqual([q.title])
})

describe('un borrador nunca se publica sin haberse mostrado entero', () => {
  const draft = `${'palabra '.repeat(425)}FIN`
  const other = `${'otra cosa '.repeat(150)}FIN`
  const order = (comment: string) => said({ kind: 'order', action: 'comment', comment })
  /** Lo que publica cada botón tiene que estar en el detalle. */
  const honest = (q: any) => {
    for (const a of q.option_actions ?? [])
      if (a.args?.comment) expect(q.detail).toContain(a.args.comment)
    if (q.options.includes('Publicar')) expect(q.detail).toContain(draft)
    else expect(q.detail).toContain('no cabe entero')
  }
  const publish = async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.replies = [order(draft)]
    await w.answer(w.merge(), { text: 'que lo arregle' })
    const q = w.open('publish')[0]
    expect(q.options).toContain('Publicar')
    honest(q)
    return { w, q }
  }

  test('con una respuesta larga del asistente arriba', async () => {
    const { w, q } = await publish()
    w.replies = [said({ kind: 'question' }), said('Respuesta. '.repeat(130))]
    await w.answer(q, { text: '¿eso está bien? '.repeat(15) })
    honest(w.open('publish')[0])
    expect(w.open('publish')[0].detail).toContain('Respuesta.')
  })

  test('con otra propuesta al lado', async () => {
    const { w, q } = await publish()
    const v = {
      kind: 'unclear',
      understood: 'y '.repeat(300),
      options: [{ action: 'comment', comment: other }],
    }
    w.replies = [said(v)]
    await w.answer(q, { text: 'mmm' })
    honest(w.open('publish')[0])
    expect(w.open('publish')[0].detail).toContain('No te propongo «Comentar en el issue»')
  })

  test('cuando el runner lo rechaza o no contesta', async () => {
    for (const status of [409, 502]) {
      const { w, q } = await publish()
      w.result = { ok: false, status, message: 'x '.repeat(200) }
      w.replies = [
        said({ understood: 'y '.repeat(300), options: [{ action: 'comment', comment: other }] }),
      ]
      await w.answer(q, { option: 0 })
      await w.at(1)
      honest(w.open('publish')[0])
    }
  })
})

test('sin checks se espera; si a los minutos sigue sin ninguno, se pregunta y se dice', async () => {
  const w = rig()
  w.facts = { ...READY, checks: undefined }
  await w.s.sync(snapshot())
  expect(w.merge()).toBeUndefined()
  expect(w.holds[MERGE_REF]).toBe('todavía no hay checks en el PR')
  // reiniciarse no vuelve a contar desde cero
  w.start()
  await w.at(6)
  expect(w.merge().detail).toContain('Este PR no tiene checks')
  await w.answer(w.merge(), { option: 0 })
  expect(w.ran.length).toBe(1)
  // un commit nuevo empieza otra vez
  w.facts = { ...READY, checks: undefined, head: 'bbbbbbb2' }
  await w.at(7)
  expect(w.merge()).toBeUndefined()
})

describe('la key que acepta pulse-termd', () => {
  test('por más vueltas que dé una pregunta, su key no crece', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    for (let i = 1; i <= 6; i++) {
      w.replies = [said({ kind: 'question' }), said(`Respuesta ${i}.`)]
      await w.answer(w.merge(), { text: '¿qué dijo ana?' })
      expect(w.merge().detail).toContain(`Respuesta ${i}.`)
      await w.answer(w.merge(), { option: 1 })
      w.result = { ok: false, status: 502, message: 'Bad Gateway' }
      await w.answer(w.merge(), { option: 0 })
      await w.at(i)
      expect(w.merge().detail).toContain('contestó 502')
    }
    expect(new Set(w.asks.map((a) => a.key)).size).toBe(w.asks.length)
    expect(Math.max(...w.asks.map((a) => a.key.length))).toBeLessThan(90)
  })

  test('una ya guardada con sufijos sumados se reconoce y se puede preguntar', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const q = w.merge()
    const saved = JSON.parse(await Bun.file(w.file).text())
    const spec = saved.open[q.key].spec
    delete saved.open[q.key]
    q.state = 'answered'
    saved.done[q.key] = Date.now()
    const at = 1798748582170
    const long = `${q.key}:again-${at}:assist-${at}:later-${at}:again-${at}`
    expect(long.length).toBeGreaterThan(128)
    saved.retry = { [q.key]: { spec: { ...spec, key: long }, at: 0 } }
    await Bun.write(w.file, JSON.stringify(saved))
    w.start()
    await w.at(20)
    expect(w.open('merge').length).toBe(1)
    await w.answer(w.merge(), { option: 0 })
    expect(w.ran.length).toBe(1)
  })

  test('si pulse-termd rechaza una, las demás siguen, se guarda y queda en el registro', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 502, message: 'Bad Gateway' }
    await w.answer(w.open('prd')[0], { option: 0 })
    await w.answer(w.merge(), { option: 0 })
    await w.answer(w.open('doubt')[0], { text: 'algo' })
    w.refuse = (r) => r.meta.kind === 'prd'
    w.replies = [said({ kind: 'question' }), said('Sí.')]
    await w.at(2)
    await settle()
    expect(w.merge().detail).toContain('contestó 502')
    // lo escrito también se leyó, y la que no se pudo sigue pendiente
    expect(w.open('doubt')[0].detail).toContain('Sí.')
    expect(w.logs.some((l) => l.includes('no la pude hacer'))).toBe(true)
    w.refuse = undefined
    w.start()
    await w.at(4)
    expect(w.open('prd')[0].detail).toContain('contestó 502')
  })
})

test('la del asistente de antes no queda huérfana si se reinicia con el runner caído', async () => {
  const w = rig()
  await w.s.sync(snapshot())
  const q = w.merge()
  const saved = JSON.parse(await Bun.file(w.file).text())
  const from = saved.open[q.key].spec
  delete saved.open[q.key]
  const key = `${q.key}:assist-5`
  saved.open[key] = { id: q.id, spec: { ...from, key, kind: 'assist', said: { text: 'x', from } } }
  await Bun.write(w.file, JSON.stringify(saved))
  w.start()
  const down = snapshot()
  down.runner = { ...down.runner, down_since: 1 }
  await w.s.sync(down)
  // otra cosa se guarda mientras tanto
  await w.s.recover()
  w.start()
  await w.at(20)
  expect(q.state).toBe('withdrawn')
  expect(w.open('merge').length).toBe(1)
})

describe('lo escrito en un PRD', () => {
  const SINCE = '2026-12-01T16:00:00.000Z'
  const prd = (w: ReturnType<typeof rig>) => w.open('prd')

  test('se conserva mientras la card espere, aunque cambie su fecha o corra un agente', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(prd(w)[0], { text: '¿incluye offline?' })
    const before = w.notices.length
    await w.at(0.1, { prd: { since: SINCE } })
    await w.at(0.2, { prd: { since: SINCE, run: true } })
    w.start()
    expect(prd(w)).toEqual([])
    w.replies = [said({ kind: 'question' }), said('No lo incluye.')]
    await w.at(2, { prd: { since: SINCE, text: 'El PRD de ahora.' } })
    await settle()
    expect(w.notices.length).toBe(before)
    expect(prd(w).length).toBe(1)
    expect(prd(w)[0].detail).toContain('No lo incluye.')
    expect(prd(w)[0].detail).toContain('El PRD de ahora.')
  })

  test('si la card pasó a Build, se avisa', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(prd(w)[0], { text: '¿incluye offline?' })
    await w.at(0.1, { prd: { build: true } })
    expect(w.notices.at(-1).title).toContain('ya no hacía falta')
  })

  test('abierta: igual si sólo cambió la fecha; se rehace con otro texto; vuelve tras un agente', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const [first] = prd(w)
    await w.at(1, { prd: { since: SINCE } })
    expect(prd(w)).toEqual([first])
    const now = { since: '2026-12-01T17:00:00.000Z', text: 'Otro PRD.' }
    await w.at(2, { prd: now })
    expect(prd(w).map((a) => a.detail)).toEqual([`${PRD_CHANGED}\n\nOtro PRD.`])
    await w.at(3, { prd: { ...now, run: true } })
    expect(prd(w)).toEqual([])
    await w.at(4, { prd: now })
    expect(prd(w).length).toBe(1)
  })

  test('con otra fecha y contestada con el plugin apagado, se cumple', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.at(1, { prd: { since: SINCE } })
    w.s.stop()
    await w.answer(prd(w)[0], { option: 0 }, true)
    w.start()
    await w.s.recover()
    await w.at(2, { prd: { since: SINCE } })
    await settle()
    expect(w.ran).toEqual([[PRD_REF, 'approve_prd', undefined]])
  })
})

describe('«Volver a revisar»: cuando esa revisión termina, se pregunta otra vez', () => {
  const T0 = '2026-12-31T20:00:00.000Z'
  const T1 = '2026-12-31T20:01:00.000Z'
  const event = (id: string, more: Partial<EventLogEntry>): EventLogEntry => ({
    id,
    type: 'issue.status_changed',
    occurred_at: T1,
    depth: 1,
    summary: { to: 'Review', author: 'julianjab' },
    outcome: 'dispatched',
    decisions: [],
    ...more,
  })
  const raw = (id: string, author = 'julianjab', delivery = `rerun-PVTI_1-${id}`) =>
    event(id, {
      type: 'github.projects_v2_item',
      delivery_id: delivery,
      depth: 0,
      summary: { to: 'Review', author },
    })
  const review = (id: string, status: ExecutionSummary['status']) =>
    ({ ...run(id, 'reviewer', 'success', 0, 1), id, status, started_at: T1 }) as ExecutionSummary
  const quiet = (w: ReturnType<typeof rig>) =>
    expect(w.asks.filter((a) => a.state === 'open' && a.meta.ref === MERGE_REF)).toEqual([])

  const again = (w: ReturnType<typeof rig>) => {
    w.replies = [said({ kind: 'order', action: 'rerun_review' })]
    return w.answer(w.merge(), { text: 'que lo revise otra vez' })
  }
  /** Pidió volver a revisar, y el runner ya anotó el pedido y corre. */
  const asked = async (how: 'texto' | 'botón' = 'texto') => {
    const w = rig()
    w.events = [event('viejo', { parent_id: 'c0', occurred_at: T0, execution_id: 'r0' })]
    w.runs = [{ ...review('r0', 'done'), started_at: T0 }]
    w.raw = [raw('c0')]
    await w.s.sync(snapshot())
    if (how === 'botón') {
      // el botón sale en la que vuelve porque el runner no quiso mergear
      w.result = { ok: false, status: 409, message: 'conflictos' }
      w.replies = [said({ understood: 'Choca.', options: [{ action: 'rerun_review' }] })]
      await w.answer(w.merge(), { option: 0 })
    }
    w.result = { ok: true, message: 'volví a correr Review', github_login: 'julianjab' }
    if (how === 'botón') await w.answer(w.merge(), { option: 1 })
    else await again(w)
    expect(w.ran.at(-1)).toEqual([MERGE_REF, 'rerun_review', undefined])
    // una revisión de antes, ya terminada, no es la que pidió
    await w.at(1)
    quiet(w)
    w.events = [event('suyo', { parent_id: 'c1' }), ...w.events]
    w.raw = [raw('c1'), ...w.raw]
    w.runs = [review('r1', 'running'), ...w.runs]
    await w.at(2, {})
    quiet(w)
    return w
  }
  const ends = (w: ReturnType<typeof rig>, status: ExecutionSummary['status'] = 'done') => {
    w.events = w.events.map((e) => (e.id === 'suyo' ? { ...e, execution_id: 'r1' } : e))
    w.runs = w.runs.map((r) => (r.id === 'r1' ? { ...r, status } : r))
  }

  for (const how of ['texto', 'botón'] as const)
    test(`una vez, con el mismo commit y tras un reinicio (${how})`, async () => {
      const w = await asked(how)
      w.start()
      ends(w)
      await w.at(3)
      const back = w.merge()
      expect(back.detail).toStartWith('La revisión que pediste terminó.')
      // una sola vez: si la aplaza o la cancela, calla otra vez
      await w.at(4)
      expect(w.open('merge').length).toBe(1)
      await w.answer(back, { text: 'mergear' })
      await w.answer(w.open('merge_confirm')[0], { option: 0 })
      w.start()
      await w.at(5)
      quiet(w)
      // los crudos, una sola lectura por evento
      expect(w.ingress).toBe(1)
    })

  test('pedirla otra vez la vuelve a preguntar otra vez', async () => {
    const w = await asked()
    ends(w)
    await w.at(3)
    await again(w)
    expect(w.ran.length).toBe(2)
    await w.at(4)
    quiet(w)
    w.events = [event('suyo2', { parent_id: 'c2', execution_id: 'r2' }), ...w.events]
    w.raw = [raw('c2'), ...(w.raw ?? [])]
    w.runs = [review('r2', 'done'), ...w.runs]
    await w.at(5)
    expect(w.merge().detail).toStartWith('La revisión que pediste terminó.')
  })

  test('si falló, lo dice', async () => {
    const w = await asked()
    ends(w, 'failed')
    await w.at(3)
    expect(w.merge().detail).toStartWith('La revisión que pediste falló')
  })

  test('la de otra persona, o un cambio de columna a mano, no cuenta', async () => {
    const w = await asked()
    const before = w.ingress
    w.events = [
      event('de-ana', { parent_id: 'c8', execution_id: 'r8' }),
      event('a-mano', { parent_id: 'c9', execution_id: 'r8' }),
    ]
    w.raw = [raw('c8', 'ana'), raw('c9', 'julianjab', 'a1b2-guid')]
    w.runs = [review('r8', 'done')]
    // el suyo no se había visto todavía
    const saved = JSON.parse(await Bun.file(w.file).text())
    for (const x of Object.values<any>(saved.reruns)) x.event = undefined
    await Bun.write(w.file, JSON.stringify(saved))
    w.start()
    await w.at(3)
    await w.at(4)
    quiet(w)
    // los que ya se sabe que no son no se vuelven a mirar
    expect(w.ingress).toBe(before + 1)
  })

  const unknown = (w: ReturnType<typeof rig>) =>
    expect(w.merge()?.detail).toStartWith('No supe cómo terminó la revisión que pediste')

  test('si el pedido cayó en una revisión que ya corría, vuelve al vencer el plazo', async () => {
    const w = await asked()
    ends(w)
    w.runs = w.runs.map((r) => (r.id === 'r1' ? { ...r, started_at: T0 } : r))
    await w.at(128)
    quiet(w)
    await w.at(131)
    unknown(w)
    await w.at(132)
    expect(w.open('merge').length).toBe(1)
  })

  test('si su evento salió de los 30 de la card: por la ejecución ya anotada o, sin ella, al vencer', async () => {
    const w = await asked()
    // anotada, y todavía corriendo
    w.events = w.events.map((e) => (e.id === 'suyo' ? { ...e, execution_id: 'r1' } : e))
    await w.at(3)
    quiet(w)
    w.events = []
    w.start()
    ends(w)
    await w.at(4)
    expect(w.merge().detail).toStartWith('La revisión que pediste terminó.')

    const lost = await asked()
    lost.events = []
    ends(lost)
    await lost.at(5)
    quiet(lost)
    lost.start()
    await lost.at(131)
    unknown(lost)
  })

  test('si el runner no da los eventos crudos, o falló leer la card antes de pedirla, vuelve al vencer', async () => {
    for (const how of ['crudos', 'antes'] as const) {
      const w = rig()
      await w.s.sync(snapshot())
      w.result = { ok: true, message: '', github_login: 'julianjab' }
      w.readFails = how === 'antes'
      await again(w)
      w.events = [event('suyo', { parent_id: 'c1', execution_id: 'r1' })]
      w.runs = [review('r1', 'done')]
      w.raw = how === 'crudos' ? undefined : [raw('c1')]
      for (let i = 1; i <= 8; i++) await w.at(i)
      quiet(w)
      expect(w.ingress).toBe(how === 'crudos' ? 5 : 0)
      await w.at(131)
      unknown(w)
    }
  })

  test('si llega otro commit mientras revisa, se pregunta por él y al terminar no se duplica', async () => {
    const w = await asked()
    w.facts = { ...READY, head: 'bbbbbbb2' }
    await w.at(3)
    expect(w.open('merge').length).toBe(1)
    ends(w)
    await w.at(4)
    expect(w.open('merge').length).toBe(1)
    // ni deja otra pendiente para cuando conteste ésa
    await w.answer(w.merge(), { text: 'mergear' })
    await w.answer(w.open('merge_confirm')[0], { option: 0 })
    await w.at(5)
    quiet(w)
  })
})

describe('un PRD se aprueba sólo si es el que vio', () => {
  const prd = (w: ReturnType<typeof rig>) => w.open('prd')[0]
  const SINCE = '2026-12-01T16:00:00.000Z'
  const NOT = 'Dijiste que lo aprobara y no lo hice: el PRD cambió después de que te lo mostré.'

  test('la pregunta lo muestra y aprobarlo corre una vez', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    expect(prd(w).detail).toBe(PRD_BODY)
    await w.answer(prd(w), { option: 0 })
    expect(w.ran).toEqual([[PRD_REF, 'approve_prd', undefined]])
  })

  test('editado sin que se notara: no se aprueba, vuelve con el nuevo y lo dice', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.prd = prdOf(`${PRD_BODY}\nY borrar la tabla.`)
    await w.answer(prd(w), { option: 0 })
    expect(w.ran).toEqual([])
    expect(prd(w).detail).toStartWith(NOT)
    expect(prd(w).detail).toContain('Y borrar la tabla.')
    await w.answer(prd(w), { option: 0 })
    expect(w.ran.length).toBe(1)
  })

  test('un cambio después de lo que se muestra también cuenta', async () => {
    const w = rig()
    const long = 'x'.repeat(9000)
    w.prd = prdOf(long)
    await w.s.sync(snapshot())
    expect(prd(w).detail).toEndWith(
      'El PRD no cabe entero aquí. Completo: https://github.com/acme/subscriptions/issues/2452',
    )
    w.prd = prdOf(`${long}y`)
    await w.answer(prd(w), { option: 0 })
    expect(w.ran).toEqual([])
    expect(prd(w).detail).toStartWith(NOT)
    // con algo arriba, el aviso de que está cortado sigue
    expect(prd(w).detail).toContain('El PRD no cabe entero aquí.')
    expect(prd(w).detail.length).toBeLessThanOrEqual(4000)
  })

  test('si no se puede leer, no se aprueba; vuelve cuando se pueda', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.prd = undefined
    await w.answer(prd(w), { option: 0 })
    await w.at(2)
    expect([w.ran, prd(w)]).toEqual([[], undefined])
    expect(w.holds[PRD_REF]).toBe('no pude leer el PRD en GitHub')
    w.prd = PRDS[PRD_REF]
    await w.at(3)
    expect(prd(w).detail).toStartWith('La última vez GitHub no contestó')
  })

  test('sin poder leerlo no se pregunta, y una ya abierta sigue', async () => {
    const w = rig()
    w.prd = undefined
    await w.s.sync(snapshot())
    expect(prd(w)).toBeUndefined()
    w.prd = PRDS[PRD_REF]
    await w.at(1)
    const q = prd(w)
    w.prd = undefined
    await w.at(2, { prd: { since: SINCE } })
    expect(prd(w)).toBe(q)
  })

  test('la fecha nueva llegó con el texto viejo: el nuevo se nota igual en la vuelta siguiente', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.at(1, { prd: { since: SINCE } })
    await w.at(2, { prd: { since: SINCE, text: 'Otro.' } })
    expect(prd(w).detail).toBe(`${PRD_CHANGED}\n\nOtro.`)
  })

  test('aprobado con el plugin apagado, y el texto cambió', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.s.stop()
    await w.answer(prd(w), { option: 0 }, true)
    w.start()
    await w.s.recover()
    await w.at(1, { prd: { since: SINCE, text: 'Otro.' } })
    await settle()
    expect(w.ran).toEqual([])
    expect(prd(w).detail).toStartWith(NOT)
  })

  test('el runner falló al aprobar, y al volver el texto es otro: lo dice', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.result = { ok: false, status: 502, message: 'Bad Gateway' }
    await w.answer(prd(w), { option: 0 })
    await w.at(2, { prd: { text: 'Otro.' } })
    expect(prd(w).detail).toStartWith(`${PRD_CHANGED}\n\nLa última vez el runner contestó 502`)
    expect(prd(w).detail).toEndWith('Otro.')
  })

  /** Una abierta por la versión de antes: sin el PRD. */
  const old = async () => {
    const w = rig()
    await w.s.sync(snapshot())
    const saved = JSON.parse(await Bun.file(w.file).text())
    const o = saved.open[prd(w).key]
    prd(w).detail = o.spec.detail = 'PRD listo para aprobar (status Refined)'
    o.spec.head = o.spec.prd = undefined
    await Bun.write(w.file, JSON.stringify(saved))
    w.start()
    return w
  }

  test('una abierta por la versión de antes, sin el PRD, se cambia por la que lo muestra', async () => {
    const w = await old()
    await w.at(1)
    expect(w.open('prd').map((a) => a.detail)).toEqual([PRD_BODY])
    // contestada antes de cambiarla: tampoco aprueba lo que no mostró
    const late = await old()
    await late.answer(prd(late), { option: 0 })
    expect(late.ran).toEqual([])
    await late.at(1)
    expect(late.open('prd').length).toBe(1)
    expect(prd(late).detail).toContain('la pregunta no mostraba el PRD')
    expect(prd(late).detail).toContain(PRD_BODY)
  })

  test('«Pedir cambios» con el plugin apagado, y el texto cambió: vuelve con el nuevo y lo dice', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.s.stop()
    await w.answer(prd(w), { option: 1 }, true)
    w.start()
    await w.s.recover()
    await w.at(1, { prd: { text: 'Otro.' } })
    await settle()
    expect(prd(w).detail).toBe(`${PRD_CHANGED}\n\nOtro.`)
  })

  test('lo que ya le contestó sigue arriba, y el cambio se dice una vez aunque cambie dos', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    w.replies = [said({ kind: 'question' }), said('Sólo WhatsApp.')]
    await w.answer(prd(w), { text: '¿qué incluye?' })
    await w.at(1, { prd: { text: 'Dos.' } })
    await w.at(2, { prd: { text: 'Tres.' } })
    expect(prd(w).detail).toContain('Sólo WhatsApp.')
    expect(prd(w).detail).toEndWith('Tres.')
    expect(prd(w).detail.split(PRD_CHANGED).length).toBe(2)
  })

  test('lo escrito se lee aunque el PRD no se pueda leer', async () => {
    const w = rig()
    await w.s.sync(snapshot())
    await w.answer(prd(w), { text: '¿qué incluye?' })
    w.prd = undefined
    w.replies = [said({ kind: 'question' }), said('Sólo WhatsApp.')]
    const before = w.prompts.length
    await w.at(2)
    await settle()
    expect(w.prompts.length).toBe(before + 2)
  })

  test('por mucho que haya arriba, queda lugar para el PRD y para decir que está cortado', () => {
    const spec = desiredAsks(snapshot(), {}, { [PRD_REF]: prdOf('p'.repeat(5000)) })[0]
    const d = dress(spec as AskSpec, 'n'.repeat(5000)).detail ?? ''
    expect(d.length).toBeLessThanOrEqual(4000)
    expect(d).toContain('p'.repeat(300))
    expect(d).toContain('El PRD no cabe entero aquí.')
  })
})

test('una nueva que pulse-termd rechaza siempre se reintenta cada vez menos, hasta cada 10 min', async () => {
  const w = rig()
  let tries = 0
  w.refuse = (r) => r.meta.kind === 'merge' && ++tries > 0
  const half = async (from: number, to: number) => {
    const before = tries
    for (let m = from; m < to; m += 0.1) await w.at(m)
    return tries - before
  }
  expect(await half(0, 1)).toBe(2)
  const rest = await half(1, 60)
  expect(rest).toBeLessThanOrEqual(10)
  expect(rest).toBeGreaterThan(6)
  w.refuse = undefined
  await w.at(75)
  expect(w.open('merge').length).toBe(1)
})

test('del texto de un PRD no queda medio emoji al cortarlo', () => {
  const d = prdDetail(prdOf('😀'.repeat(3000)), 'https://x', 3999)
  // una mitad suelta no pasa por UTF-8: vuelve cambiada
  expect(Buffer.from(d).toString()).toBe(d)
  expect(prdOf('a\r\nb ').hash).toBe(prdOf('a\nb').hash)
})

describe('la pregunta que devuelve pulse-termd puede ser una vieja con la misma key', () => {
  const KINDS = [
    {
      kind: 'prd',
      ref: PRD_REF,
      action: 'approve_prd',
      change: (w: ReturnType<typeof rig>) => {
        w.prd = prdOf('Otro PRD.')
      },
    },
    {
      kind: 'merge',
      ref: MERGE_REF,
      action: 'merge',
      change: (w: ReturnType<typeof rig>) => {
        // lo que se ve es igual: sólo cambió el commit
        w.facts = { ...READY, head: 'bbbbbbb2' }
      },
    },
  ]
  /** Se creó la pregunta y la respuesta de pulse-termd se perdió. */
  const lost = async (kind: string) => {
    const w = rig()
    w.refuse = (r) => r.meta.kind !== kind
    w.loseReply = true
    await w.s.sync(snapshot())
    expect(w.open(kind).length).toBe(1)
    return { w, first: w.open(kind)[0] }
  }

  for (const { kind, ref, action, change } of KINDS) {
    test(`${kind}: cambió antes del reintento: se retira y se pregunta por lo de ahora`, async () => {
      const { w, first } = await lost(kind)
      change(w)
      await w.at(1)
      expect(first.state).toBe('withdrawn')
      expect(w.open(kind).length).toBe(1)
      const now = w.open(kind)[0]
      expect(now.key.length).toBeLessThan(90)
      await w.answer(now, { option: 0 })
      expect(w.ran).toEqual([[ref, action, undefined]])
      // hecho, y la card todavía no se movió: la vieja no vuelve
      await w.at(2)
      expect(w.open(kind)).toEqual([])
    })

    test(`${kind}: contestó la vieja antes del reintento, y cambió: no corre y se dice`, async () => {
      const { w, first } = await lost(kind)
      await w.answer(first, { option: 0 })
      change(w)
      w.start()
      await w.at(1)
      await settle()
      expect(w.ran).toEqual([])
      expect(w.open(kind)[0].detail).toStartWith(
        `Contestaste «${first.options[0]}» cuando esta pregunta decía otra cosa, y no se hizo nada.`,
      )
      await w.at(2)
      expect(w.open(kind).length).toBe(1)
    })

    test(`${kind}: contestó la vieja antes del reintento, sin cambios: corre una vez`, async () => {
      const { w, first } = await lost(kind)
      await w.answer(first, { option: 0 })
      w.start()
      await w.at(1)
      await settle()
      await w.at(2)
      expect(w.ran).toEqual([[ref, action, undefined]])
    })

    test(`${kind}: sin asks.json, con otra cosa abierta`, async () => {
      const w = rig()
      await w.s.sync(snapshot())
      const first = w.open(kind)[0]
      w.s.stop()
      rmSync(w.file)
      change(w)
      w.start()
      await w.at(1)
      expect(first.state).toBe('withdrawn')
      expect(w.open(kind).length).toBe(1)
      // lo que no cambió se queda con la que había
      expect(w.asks.filter((a) => a.meta.kind === 'doubt').length).toBe(1)
    })

    test(`${kind}: sin asks.json, una ya contestada no corre otra vez`, async () => {
      const w = rig()
      await w.s.sync(snapshot())
      await w.answer(w.open(kind)[0], { option: 0 })
      expect(w.ran.length).toBe(1)
      w.s.stop()
      rmSync(w.file)
      w.start()
      await w.at(1)
      await settle()
      expect(w.ran.length).toBe(1)
      expect(w.open(kind)[0].detail).toStartWith('Contestaste «')
      expect(w.open(kind)[0].detail).toContain('no sé si se hizo')
      await w.at(2)
      expect(w.open(kind).length).toBe(1)
    })
  }

  test('una duda con otras opciones tampoco corre la que ocupa ese lugar', async () => {
    const { w, first } = await lost('doubt')
    await w.answer(first, { option: 0 })
    const now = Date.now() + MIN
    const snap = snapshot(now)
    for (const c of snap.cards) if (c.agent_options) c.agent_options = ['Borrar todo', 'Nada']
    await w.s.sync(snap, now)
    await settle()
    expect(w.ran).toEqual([])
    expect(w.open('doubt')[0].options[0]).toBe('Borrar todo')
  })

  test('si no se puede retirar la vieja, no quedan dos: se intenta después', async () => {
    const { w, first } = await lost('prd')
    w.prd = prdOf('Otro PRD.')
    w.unaskFails = true
    await w.at(1)
    expect(w.open('prd')).toEqual([first])
    w.unaskFails = false
    await w.at(3)
    expect(w.open('prd').length).toBe(1)
    expect(w.open('prd')[0].detail).toContain('Otro PRD.')
  })

  test('un pulse-termd que no devuelve `meta` no hace preguntar sin fin', async () => {
    const w = rig()
    w.noMeta = true
    await w.s.sync(snapshot())
    await w.at(1)
    expect(w.open('merge').length).toBe(1)
    expect(w.asks.filter((a) => a.meta.kind === 'merge').length).toBe(2)
  })

  test('una que Julián descartó vuelve sólo si ahora decide otra cosa', async () => {
    const dismissed = async (kind: string) => {
      const { w, first } = await lost(kind)
      first.state = 'withdrawn'
      first.dismissed_by = 'window'
      return w
    }
    const same = await dismissed('prd')
    await same.at(1)
    expect(same.open('prd')).toEqual([])

    const changed = await dismissed('prd')
    changed.prd = prdOf('Otro PRD.')
    await changed.at(1)
    expect(changed.open('prd').length).toBe(1)

    const doubt = await dismissed('doubt')
    const now = Date.now() + MIN
    const snap = snapshot(now)
    for (const c of snap.cards) if (c.agent_options) c.title = 'Con otro título'
    await doubt.s.sync(snap, now)
    expect(doubt.open('doubt')).toEqual([])
  })

  test('el daemon muere justo al preguntar: lo contestado se cumple una vez', async () => {
    const w = rig()
    w.refuse = (r) => r.meta.kind !== 'prd'
    w.diesAsking = true
    void w.s.sync(snapshot())
    await settle()
    w.diesAsking = false
    await w.answer(w.open('prd')[0], { option: 0 }, true)
    w.start()
    await w.at(1)
    await settle()
    expect(w.ran).toEqual([[PRD_REF, 'approve_prd', undefined]])
  })

  test('si falla al preguntar otra vez, se intenta después', async () => {
    const { w } = await lost('prd')
    w.prd = prdOf('Otro PRD.')
    w.refuse = (r) => r.key.includes(':again-') || r.meta.kind !== 'prd'
    await w.at(1)
    expect(w.open('prd')).toEqual([])
    w.refuse = undefined
    w.start()
    await w.at(3)
    expect(w.open('prd')[0].detail).toContain('Otro PRD.')
  })

  test('lo mandado sin respuesta se olvida cuando la card ya no espera', async () => {
    const { w } = await lost('prd')
    const sent = async () => JSON.parse(await Bun.file(w.file).text()).sent as string[]
    expect((await sent()).some((k) => k.includes(PRD_REF))).toBe(true)
    await w.at(1, { prd: { build: true } })
    expect((await sent()).some((k) => k.includes(PRD_REF))).toBe(false)
  })
})

test('lo retenido que quedó en la caché de la vista se limpia en la primera vuelta', async () => {
  const w = rig()
  w.holds = { [MERGE_REF]: 'falta tu review' }
  await w.s.sync(snapshot())
  expect(w.holds).toEqual({})
})

test('gh se lee de a pocas cards a la vez', async () => {
  const w = rig()
  const snap = snapshot()
  const merge = snap.cards.find((c) => c.ref === MERGE_REF)!
  for (let i = 0; i < 11; i++) snap.cards.push({ ...merge, ref: `acme/web#${i}` })
  let now = 0
  let max = 0
  w.reading = async () => {
    max = Math.max(max, ++now)
    await Bun.sleep(5)
    now--
  }
  await w.s.sync(snap)
  expect(w.open('merge').length).toBe(12)
  expect(max).toBe(5)
})
