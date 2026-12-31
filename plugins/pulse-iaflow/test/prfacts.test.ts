/** Cuándo se pregunta un merge (pulse-term/T1480): lo que se lee del PR y la regla. */
import { describe, expect, test } from 'bun:test'

import { DEFAULTS } from '../src/config.js'
import { PrdCache } from '../src/daemon/prdtext.js'
import { PrFactsCache, parsePr } from '../src/daemon/prfacts.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot } from '../src/model/snapshot.js'
import { desiredAsks, holdsOf } from '../src/pulse/asks.js'
import { mergeHold } from '../src/pulse/merge.js'
import { exec } from '../src/runner/token.js'
import { runnerView } from '../src/view/runner.js'
import {
  checksOf,
  detail,
  inbox,
  MERGE_REF,
  NOW,
  PRD_BODY,
  PRD_REF,
  PRDS,
  prData,
  READY,
  review,
  tasks,
} from './fixtures.js'

const BOTS = ['ai-agents-acme']
const hold = (pr: Record<string, unknown> = {}) => mergeHold(parsePr(prData(pr), BOTS))
const reviews = (...nodes: unknown[]) => ({ latestOpinionatedReviews: { nodes } })

test('un programa que no termina se corta', async () => {
  const at = Date.now()
  expect((await exec(['sleep', '5'], 100)).code).not.toBe(0)
  expect(Date.now() - at).toBeLessThan(3000)
})

test('si gh falla sin nada en la caché, espera antes de leer otra vez', async () => {
  let calls = 0
  const cache = new PrFactsCache(
    async () => {
      calls++
      return { code: 1, stdout: '' }
    },
    () => 7,
  )
  for (const t of [0, 1_000, 20_000]) await cache.get('acme/web#7', NOW + t)
  expect(calls).toBe(1)
  await cache.get('acme/web#7', NOW + 31_000)
  expect(calls).toBe(2)
  // antes de mergear se lee siempre
  await cache.get('acme/web#7', NOW + 31_001, true)
  expect(calls).toBe(3)
})

test('una aprobación de otro commit cuenta para preguntar, y la pregunta lo dice', () => {
  const old = (login: string) => ({ ...review('APPROVED', login), commit: { oid: 'aaaaaaa0' } })
  const now = (login: string) => ({ ...review('APPROVED', login), commit: { oid: 'aaaaaaa1' } })
  const ask = (...r: unknown[]) => {
    const t = tasks()
    const cards = buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)])))
    const facts = parsePr(prData(reviews(...r)), BOTS)
    const snap = { ...emptySnapshot('http://runner'), at: NOW, cards }
    return desiredAsks(snap, { [MERGE_REF]: facts! }).find((a) => a.kind === 'merge')?.detail
  }
  expect(ask(now('ana'))).not.toContain('antes del último commit')
  expect(ask(old('ana'))).toContain('@ana aprobó antes del último commit')
  expect(ask(old('ana'), now('caro'), old('dani'))).toContain(
    '@ana, @dani aprobaron antes del último commit',
  )
  // la de una cuenta automática no se nombra
  expect(ask(now('ana'), old('ai-agents-acme'))).not.toContain('antes del último commit')
})

describe('cuándo se pregunta un merge', () => {
  test('en verde y con la aprobación de una persona, sí', () => {
    expect(hold()).toBeUndefined()
    // sin checks todavía no se sabe; pasado el rato (`no_checks`), sí
    const none = parsePr(prData({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }))!
    expect(mergeHold(none)).toBe('todavía no hay checks en el PR')
    expect(mergeHold({ ...none, no_checks: true })).toBeUndefined()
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
    // un fallo no se guarda como lectura: la próxima, sin caché, lo reintenta
    out = { code: 0, stdout: JSON.stringify({ data: prData() }) }
    expect((await cache.get('acme/web#7', Date.now(), true))?.head).toBe('aaaaaaa1')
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
  expect(holdsOf(snap, { [MERGE_REF]: { ...READY, state: 'MERGED' } }, PRDS)).toEqual({})
})

test('el PRD se lee del cuerpo del issue; con otra fecha de la card, otra vez', async () => {
  const asked: string[][] = []
  let out = { code: 0, stdout: JSON.stringify({ data: prData() }) }
  const prds = new PrdCache(async (argv) => {
    asked.push(argv)
    return out
  })
  const get = (t: number, since?: string) =>
    prds.get(PRD_REF, NOW + t, since === undefined, since).then((p) => p?.text)
  expect(await get(0, 'a')).toBe(PRD_BODY)
  expect(asked[0]).toContain('number=2452')
  expect(asked[0]).toContain('name=subscriptions')
  await get(1, 'a')
  expect(asked.length).toBe(1)
  await get(2, 'b')
  // antes de aprobar, siempre; y lo leído sirve para la vuelta que sigue
  await get(3)
  await get(4, 'b')
  expect(asked.length).toBe(3)
  out = { code: 1, stdout: '' }
  expect(await get(5)).toBeUndefined()
})
