/** Cuándo se pregunta un merge (pulse-term/T1480): lo que se lee del PR y la regla. */
import { describe, expect, test } from 'bun:test'

import { DEFAULTS } from '../src/config.js'
import { PrFactsCache, parsePr } from '../src/daemon/prfacts.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot } from '../src/model/snapshot.js'
import { holdsOf } from '../src/pulse/asks.js'
import { mergeHold } from '../src/pulse/merge.js'
import { runnerView } from '../src/view/runner.js'
import {
  checksOf,
  detail,
  inbox,
  MERGE_REF,
  NOW,
  prData,
  READY,
  review,
  tasks,
} from './fixtures.js'

const BOTS = ['ai-agents-acme']
const hold = (pr: Record<string, unknown> = {}) => mergeHold(parsePr(prData(pr), BOTS))
const reviews = (...nodes: unknown[]) => ({ latestOpinionatedReviews: { nodes } })

describe('cuándo se pregunta un merge', () => {
  test('en verde y con la aprobación de una persona, sí', () => {
    expect(hold()).toBeUndefined()
    // sin checks en el PR no hay nada que esperar
    expect(hold({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } })).toBeUndefined()
  })

  test('la aprobación de un bot, de una cuenta automática o de quien abrió el PR no cuenta', () => {
    const none = 'falta la aprobación de una persona'
    expect(hold(reviews())).toBe(none)
    expect(hold(reviews(review('APPROVED', 'github-actions', 'Bot')))).toBe(none)
    // GitHub la da como `User`
    expect(hold(reviews(review('APPROVED', 'AI-agents-acme')))).toBe(none)
    expect(hold(reviews(review('APPROVED', 'beto')))).toBe(none)
    expect(hold(reviews(review('DISMISSED', 'ana')))).toBe(none)
  })

  test('con request changes de cualquiera, no, aunque otro apruebe', () => {
    const both = reviews(review('APPROVED', 'ana'), review('CHANGES_REQUESTED', 'caro'))
    expect(hold(both)).toBe('pidió cambios @caro')
    const bot = reviews(review('APPROVED', 'ana'), review('CHANGES_REQUESTED', 'ai-agents-acme'))
    expect(hold(bot)).toBe('pidió cambios @ai-agents-acme')
  })

  test('si a Julián le pidieron review y no lo ha dado, no', () => {
    const asked = (login: string) => ({
      reviewRequests: { nodes: [{ requestedReviewer: { login } }] },
    })
    expect(hold(asked('julianjab'))).toBe('falta tu review')
    expect(hold(asked('caro'))).toBeUndefined()
  })

  test('el CI: pendiente o en rojo, no; con más de 100 checks manda el resumen', () => {
    expect(hold({ commits: checksOf('PENDING', 2, 9) })).toBe('el CI no está en verde (2 de 9)')
    expect(hold({ commits: checksOf('SUCCESS', 100, 140) })).toBeUndefined()
    expect(hold({ commits: checksOf('FAILURE', 100, 140) })).toBe(
      'el CI no está en verde (100 de 140)',
    )
  })

  test('si no se pudo leer, no se pregunta y se dice', async () => {
    expect(parsePr({ repository: { pullRequest: null } })).toBeUndefined()
    let out = { code: 1, stdout: '' }
    const cache = new PrFactsCache(
      async () => out,
      () => 7,
    )
    expect(mergeHold(await cache.get('acme/web#7'))).toBe('no pude leer el PR en GitHub')
    // un fallo no se guarda: la próxima lectura lo reintenta
    out = { code: 0, stdout: JSON.stringify({ data: prData() }) }
    expect((await cache.get('acme/web#7'))?.head).toBe('aaaaaaa1')
  })
})

test('la vista Runner dice por qué no se pregunta', () => {
  const t = tasks()
  const cards = buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)])))
  const snap = { ...emptySnapshot('http://runner'), at: NOW, cards }
  const facts = { ...READY, review_mine: true }
  const sub = (holds?: Record<string, string>) =>
    (runnerView({ snap: { ...snap, holds }, query: '', cfg: DEFAULTS, now: NOW }).sections as any[])
      .flatMap((s) => s.rows)
      .find((r) => r.id === MERGE_REF).sub
  expect(sub()).toBe('tú: merge · US$ 2,10')
  expect(sub(holdsOf(snap, { [MERGE_REF]: facts }))).toBe(
    'tú: merge · sin preguntarte: falta tu review · US$ 2,10',
  )
  expect(sub(holdsOf(snap))).toContain('sin preguntarte: no pude leer el PR en GitHub')
  // mergeado y el runner todavía no se enteró: no espera nada
  expect(holdsOf(snap, { [MERGE_REF]: { ...READY, state: 'MERGED' } })).toEqual({})
})
