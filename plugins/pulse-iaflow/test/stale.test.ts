/**
 * Con el runner caído no se pregunta nada, y un PR que ya no está abierto no se pregunta si mergear (pulse-term
 * T661): el runner no contestaba y «¿Mergeo crm-claude-agents#203?» volvía a salir cada vez que Julián decía
 * «Después», con un PR que ya estaba mergeado.
 */
import { describe, expect, test } from 'bun:test'

import { parsePrView } from '../src/daemon/prfacts.js'
import { PulseSync } from '../src/daemon/pulse-sync.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { desiredAsks } from '../src/pulse/asks.js'
import type { PulseLink } from '../src/pulse/link.js'
import { detail, epic, inbox, NOW, tasks } from './fixtures.js'

function snapshot(down?: number): Snapshot {
  const t = tasks()
  const s = emptySnapshot('http://runner')
  return {
    ...s,
    at: NOW,
    runner: {
      url: 'http://runner',
      live: down === undefined,
      slow: false,
      ...(down !== undefined ? { down_since: down } : {}),
    },
    cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
    epics: { 'la-haus/subscriptions#2440': epic() },
    explains: {},
  }
}

/** Un pulse-termd de mentira: cuenta las preguntas que se le hacen. */
function fakeLink() {
  const asked: string[] = []
  const link = {
    up: true,
    features: ['ask_lane'],
    panes: async () => [],
    annotate: async () => ({}),
    asks: async () => [],
    unask: async () => ({}),
    notice: async () => ({}),
    ask: async (req: any) => {
      asked.push(req.key)
      return { id: `ask-${asked.length}`, state: 'open' }
    },
  }
  return { link: link as unknown as PulseLink, asked }
}

function sync(link: PulseLink, facts: Record<string, any> = {}) {
  return new PulseSync(link, {
    asksPath: null,
    enabled: () => true,
    group: () => '',
    runAction: async () => ({ ok: true, message: '' }),
    prFacts: async (ref) => facts[ref],
    afterAction: () => {},
    log: () => {},
  })
}

describe('lo viejo no se pregunta (T661)', () => {
  test('con el runner caído no se crea ninguna pregunta; al volver, sí', async () => {
    const { link, asked } = fakeLink()
    const s = sync(link)
    await s.sync(snapshot(NOW - 60_000), NOW)
    expect(asked).toEqual([])
    await s.sync(snapshot(), NOW)
    expect(asked.length).toBeGreaterThan(0)
  })

  test('un PR mergeado o cerrado no se pregunta si mergear', () => {
    const snap = snapshot()
    const ref = desiredAsks(snap).find((a) => a.kind === 'merge')!.ref
    expect(desiredAsks(snap, { [ref]: { state: 'OPEN' } }).some((a) => a.kind === 'merge')).toBe(
      true,
    )
    for (const state of ['MERGED', 'CLOSED'])
      expect(desiredAsks(snap, { [ref]: { state } }).some((a) => a.kind === 'merge')).toBe(false)
  })

  test('gh pr view trae el estado', () => {
    expect(parsePrView({ state: 'MERGED', reviews: [] }).state).toBe('MERGED')
    expect(parsePrView({ reviews: [] }).state).toBeUndefined()
  })
})
