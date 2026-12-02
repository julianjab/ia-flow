import { describe, expect, test } from 'bun:test'

import { DEFAULTS } from '../src/config.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { complete } from '../src/view/complete.js'
import { domainOf, parse, plain, term, words } from '../src/view/query.js'
import { runnerView } from '../src/view/runner.js'
import { detail, epic, inbox, NOW, tasks } from './fixtures.js'

function snapshot(): Snapshot {
  const t = tasks()
  return {
    ...emptySnapshot('http://runner'),
    at: NOW,
    runner: { url: 'http://runner', live: true, slow: false, version: '0.41.2' },
    cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
    epics: { 'la-haus/subscriptions#2440': epic() },
    explains: {},
  }
}

// los mismos casos que crates/plugins/src/query_tests.rs de pulse-term (T647)
describe('la forma común del campo', () => {
  test('palabras con comillas y espacios de más', () => {
    expect(words('  label:"needs design"  -org:x deploy ')).toEqual([
      'label:needs design',
      '-org:x',
      'deploy',
    ])
    expect(words('   ')).toEqual([])
    expect(words('"a b')).toEqual(['a b'])
  })

  test('clave:valor, negar y sueltas', () => {
    expect(words('is:Mine -owner:nadie T519 -deploy').map(term)).toEqual([
      { not: false, key: 'is', value: 'Mine' },
      { not: true, key: 'owner', value: 'nadie' },
      { not: false, value: 'T519' },
      { not: true, value: 'deploy' },
    ])
  })

  test('a medio escribir', () => {
    expect(term('owner:')).toEqual({ not: false, key: 'owner', value: '' })
    expect(term('-')).toEqual({ not: false, value: '-' })
    expect(term(':x')).toEqual({ not: false, value: ':x' })
    expect(term('STATUS:a:b')).toEqual({ not: false, key: 'status', value: 'a:b' })
  })
})

describe('lo que entiende el Runner', () => {
  test('is: con alias, repo:, status:, números y palabras', () => {
    expect(parse('es:toca repo:core -status:Build #88 flujo foo:bar repo:')).toEqual([
      { kind: 'is', is: 'need', not: false },
      { kind: 'repo', value: 'core', not: false },
      { kind: 'status', value: 'build', not: true },
      { kind: 'num', n: 88, not: false },
      { kind: 'word', value: 'flujo', not: false },
      { kind: 'word', value: 'foo:bar', not: false },
    ])
    expect(plain(parse(''))).toBe(true)
    expect(plain(parse('is:active'))).toBe(true)
    expect(plain(parse('is:need'))).toBe(false)
    expect(domainOf(parse('is:failed repo:x'))).toBe('failed')
    expect(domainOf(parse('hoy'))).toBe('active')
    expect(domainOf(parse('is:hoy'))).toBe('today')
  })

  test('vacío es Activas, sin segmentos ni menús', () => {
    const v = runnerView({ snap: snapshot(), query: '', cfg: DEFAULTS, now: NOW }) as any
    expect(v.segments).toBeUndefined()
    expect(v.menus).toBeUndefined()
    expect(v.sections[0].label).toBe('Épicas')
  })

  test('is:need deja lo tuyo por etapa, sin épicas ni tablero', () => {
    const v = runnerView({
      snap: snapshot(),
      query: 'is:need',
      cfg: DEFAULTS,
      now: NOW,
      width: 880,
    }) as any
    expect(v.layout).toBeUndefined()
    expect(v.sections.map((s: any) => s.label)).not.toContain('Épicas')
    const rows = v.sections.flatMap((s: any) => s.rows)
    expect(rows.length).toBe(3)
    expect(rows.map((r: any) => r.id)).toContain('julianjab/ia-flow#88')
  })

  test('un número va a esa card; lo que no está da el vacío con lo escrito', () => {
    const v = runnerView({ snap: snapshot(), query: '#88', cfg: DEFAULTS, now: NOW }) as any
    expect(v.sections.flatMap((s: any) => s.rows).map((r: any) => r.id)).toEqual([
      'julianjab/ia-flow#88',
    ])
    const none = runnerView({ snap: snapshot(), query: 'zzz', cfg: DEFAULTS, now: NOW }) as any
    expect(none.sections).toEqual([])
    expect(none.empty.title).toBe('Nada con «zzz»')
  })

  test('is:failed con repo: y -repo:', () => {
    const q = (query: string) =>
      (
        runnerView({ snap: snapshot(), query, cfg: DEFAULTS, now: NOW }) as any
      ).sections[0].rows.map((r: any) => r.id)
    expect(q('is:failed')).toEqual(['la-haus/lh-seller#4858'])
    expect(q('is:failed repo:lh-seller')).toEqual(['la-haus/lh-seller#4858'])
    expect(q('is:failed -repo:lh')).toEqual([])
  })
})

describe('el autocompletado', () => {
  test('vacío: los Atajos con su cuenta, también cada repo', () => {
    const c = complete('', 0, snapshot(), DEFAULTS, NOW) as any
    expect(c.title).toBe('Atajos')
    expect(c.options[0]).toEqual({
      label: 'is:need',
      side: 'Te necesitan · 3',
      value: 'is:need ',
      cursor: 8,
    })
    expect(c.options.map((o: any) => o.label)).toContain('is:failed')
    expect(c.options.some((o: any) => o.label.startsWith('repo:'))).toBe(true)
  })

  test('las claves, sus valores y el - que se conserva', () => {
    const keys = complete('x ', 2, snapshot(), DEFAULTS, NOW) as any
    expect(keys.options.map((o: any) => o.label)).toEqual(['is:', 'repo:', 'status:'])
    const st = complete('-estado:bu', 10, snapshot(), DEFAULTS, NOW) as any
    expect(st.options[0]).toMatchObject({ label: 'Build', value: '-status:Build ', cursor: 14 })
    expect(complete('flujo', 5, snapshot(), DEFAULTS, NOW)).toBeNull()
  })
})
