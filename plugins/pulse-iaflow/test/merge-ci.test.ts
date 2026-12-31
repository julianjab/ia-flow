/**
 * «¿Mergeo …?» sólo con el CI del PR en verde: con checks pendientes o en rojo no se pregunta, una
 * pregunta abierta se retira si el CI vuelve a correr (un push con `reviewed` puesto), y vuelve a
 * preguntarse cuando termina en verde, aunque la card siga esperando desde el mismo momento.
 */
import { describe, expect, test } from 'bun:test'

import { PulseSync } from '../src/daemon/pulse-sync.js'
import { buildCards } from '../src/model/cards.js'
import { diff } from '../src/model/events.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { desiredAsks } from '../src/pulse/asks.js'
import type { PulseLink } from '../src/pulse/link.js'
import type { PrFacts } from '../src/pulse/merge.js'
import { detail, epic, inbox, NOW, PRDS, READY, tasks } from './fixtures.js'

const REF = 'acme/lh-seller#4861'

function snapshot(): Snapshot {
  const t = tasks()
  return {
    ...emptySnapshot('http://runner'),
    at: NOW,
    runner: { url: 'http://runner', live: true, slow: false },
    cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
    epics: { 'acme/subscriptions#2440': epic() },
    explains: {},
  }
}

const checks = (passed: number, total = 9): PrFacts => ({
  ...READY,
  checks: { passed, total },
})

const asksMerge = (facts: PrFacts) =>
  desiredAsks(snapshot(), { [REF]: facts }).some((a) => a.kind === 'merge' && a.ref === REF)

/** Un pulse-termd de mentira que, como el de verdad, devuelve la misma pregunta por su `key`
 *  (también una retirada) y marca `withdrawn` al retirarla. */
function fakeTermd() {
  const asks: Array<{ id: string; key: string; state: string }> = []
  const link = {
    up: true,
    features: ['ask_lane'],
    panes: async () => [],
    annotate: async () => ({}),
    asks: async () => asks,
    notice: async () => ({}),
    ask: async (req: { key: string }) => {
      const same = asks.find((a) => a.key === req.key)
      if (same) return same
      const a = { id: `ask-${asks.length + 1}`, key: req.key, state: 'open' }
      asks.push(a)
      return a
    },
    unask: async (id: string) => {
      const a = asks.find((x) => x.id === id)
      if (a) a.state = 'withdrawn'
      return a
    },
  }
  const openMerge = () =>
    asks.filter((a) => a.state === 'open' && a.key.startsWith(`iaflow:merge:${REF}:`))
  return { link: link as unknown as PulseLink, asks, openMerge }
}

function syncWith(link: PulseLink, facts: { now: PrFacts }, fresh: boolean[]) {
  return new PulseSync(link, {
    asksPath: null,
    enabled: () => true,
    group: () => '',
    runAction: async () => ({ ok: true, message: '' }),
    prd: async (ref) => PRDS[ref],
    prFacts: async (ref, isFresh) => {
      if (ref === REF) fresh.push(isFresh === true)
      return ref === REF ? facts.now : undefined
    },
    afterAction: () => {},
    log: () => {},
  })
}

describe('el merge espera al CI', () => {
  test('con checks pendientes o en rojo no se pregunta; con todos en verde, sí', () => {
    expect(asksMerge(checks(2))).toBe(false)
    expect(asksMerge(checks(9))).toBe(true)
    // sin checks en el PR no hay nada que esperar
    expect(asksMerge({ ...READY, checks: undefined, no_checks: true })).toBe(true)
  })

  test('una abierta se retira si el CI vuelve a correr, y vuelve a preguntarse en verde', async () => {
    const { link, asks, openMerge } = fakeTermd()
    const facts = { now: checks(2) }
    const fresh: boolean[] = []
    const s = syncWith(link, facts, fresh)

    await s.sync(snapshot(), NOW)
    expect(openMerge()).toEqual([])

    facts.now = checks(9)
    await s.sync(snapshot(), NOW)
    expect(openMerge().length).toBe(1)
    const first = openMerge()[0]!.key

    // un push reinicia el CI con la card todavía esperando el merge desde el mismo momento
    facts.now = checks(3)
    await s.sync(snapshot(), NOW)
    expect(openMerge()).toEqual([])
    expect(asks.find((a) => a.key === first)?.state).toBe('withdrawn')

    facts.now = checks(9)
    await s.sync(snapshot(), NOW)
    expect(openMerge().length).toBe(1)
    expect(openMerge()[0]!.key).not.toBe(first)
    expect(openMerge()[0]!.key.startsWith(`${first}:again-`)).toBe(true)
  })

  test('uno que no se puede preguntar se relee sin caché cada 30 s, no en cada vuelta', async () => {
    const { link } = fakeTermd()
    const facts = { now: checks(9) }
    const fresh: boolean[] = []
    const s = syncWith(link, facts, fresh)
    await s.sync(snapshot(), NOW) // antes de la primera pregunta
    await s.sync(snapshot(), NOW) // ya preguntada, todo verde: la caché alcanza
    facts.now = checks(4)
    await s.sync(snapshot(), NOW) // la caché vence y trae el CI corriendo: se retira
    await s.sync(snapshot(), NOW + 1_000)
    await s.sync(snapshot(), NOW + 31_000)
    expect(fresh).toEqual([true, false, false, false, true])
  })

  test('no hay pr_ready mientras la card espera el CI, sí cuando pasa a merge', () => {
    const merge = snapshot().cards
    const waiting = merge.map((c) =>
      c.ref === REF ? { ...c, kind: 'ci' as const, group: 'run' as const } : c,
    )
    const types = (before: typeof merge, after: typeof merge) =>
      diff(before, after, { card_usd: 5 })
        .filter((e) => e.ref === REF)
        .map((e) => e.type)
    expect(types(merge, waiting)).not.toContain('ia-flow.card.pr_ready')
    expect(types(waiting, waiting)).not.toContain('ia-flow.card.pr_ready')
    expect(types(waiting, merge)).toContain('ia-flow.card.pr_ready')
  })
})
