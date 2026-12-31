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

import { ControlClient } from '../src/control.js'
import { type ActionResult, PulseSync } from '../src/daemon/pulse-sync.js'
import { nextTry } from '../src/daemon/reads.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { LATER } from '../src/pulse/asks.js'
import type { AssistReply } from '../src/pulse/assist.js'
import { PulseLink } from '../src/pulse/link.js'
import type { PrFacts } from '../src/pulse/merge.js'
import { detail, inbox, MERGE_REF, READY, tasks } from './fixtures.js'

setDefaultTimeout(20_000)
const MIN = 60_000
const said = (v: unknown): AssistReply => ({
  ok: true,
  text: typeof v === 'string' ? v : JSON.stringify(v),
})
const settle = () => Bun.sleep(5)

/** `since`: desde cuándo espera la card del merge; `gone`, ya no espera. */
function snapshot(at = Date.now(), opts: { since?: string; gone?: string } = {}): Snapshot {
  const t = tasks()
  const i = inbox()
  for (const x of t.tasks)
    if (x.ref === MERGE_REF) x.actions = ['merge', 'comment', 'rerun_review', 'stop']
  for (const x of i.items) if (opts.since && x.ref === MERGE_REF) x.since = opts.since
  i.items = i.items.filter((x) => x.ref !== opts.gone)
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
        prFacts: async () => w.facts,
        afterAction: () => {},
        log: () => {},
        holds: (h) => {
          w.holds = h
        },
        assist: async (p) => {
          w.prompts.push(p)
          if (w.hang) return new Promise(() => {})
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
      const same = asks.find((a) => a.key === req.key)
      if (same) return same
      const a = { ...req, id: `ask-${asks.length + 1}`, state: 'open' }
      asks.push(a)
      return a
    },
    unask: async (id: string) => {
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
