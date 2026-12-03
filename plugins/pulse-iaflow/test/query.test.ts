import { describe, expect, test } from 'bun:test'

import { DEFAULTS } from '../src/config.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { oneLine, type Sessions } from '../src/pulse/sessions.js'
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
    expect(keys.options.map((o: any) => o.label)).toEqual(['is:', 'repo:', 'status:', 'session:'])
    const st = complete('-estado:bu', 10, snapshot(), DEFAULTS, NOW) as any
    expect(st.options[0]).toMatchObject({ label: 'Build', value: '-status:Build ', cursor: 14 })
    expect(complete('flujo', 5, snapshot(), DEFAULTS, NOW)).toBeNull()
  })
})

// T708: las cards de una sesión de pulse-term, por los refs de su panel (meta.github del hook de Claude Code)
describe('session:', () => {
  const sessions: Sessions = {
    focus: 'pulse-7',
    panes: [
      {
        id: 'pulse-7',
        name: 'ia-flow 88',
        owners: {
          'claude-code': {
            meta: {
              github: {
                refs: [{ repo: 'julianjab/ia-flow', number: 88, kind: 'issue', role: 'touched' }],
              },
            },
          },
        },
      },
      {
        id: 'pulse-9',
        name: 'lh',
        owners: {
          'pulse-github': { meta: { github_follow: { refs: ['la-haus/lh-seller#4858'] } } },
        },
      },
      { id: 'pulse-3', name: 'vacía' },
      // T728: de un pulse-termd viejo, con saltos en el nombre
      {
        id: 'pulse-12',
        name: 'Agente: ajustar\n\n1. tags',
        owners: {
          x: { meta: { github: { refs: [{ repo: 'la-haus/ai-mobile-app', number: 917 }] } } },
        },
      },
    ],
  }
  const ids = (query: string, s: Sessions | undefined = sessions) =>
    runnerView({ snap: snapshot(), query, cfg: DEFAULTS, now: NOW, sessions: s }).sections as any[]

  test('por nombre, por id, current y negada', () => {
    const rows = (q: string, s?: Sessions) =>
      ids(q, s).flatMap((x: any) => x.rows.map((r: any) => r.id))
    expect(rows('session:"ia-flow 88"')).toEqual(['julianjab/ia-flow#88'])
    expect(rows('session:current')).toEqual(['julianjab/ia-flow#88'])
    expect(rows('sesión:pulse-7')).toEqual(['julianjab/ia-flow#88'])
    expect(rows('is:failed session:lh')).toEqual(['la-haus/lh-seller#4858'])
    expect(rows('-session:current')).not.toContain('julianjab/ia-flow#88')
    // una sesión abierta sin cards, o una que no está, es un vacío
    expect(rows('session:vacía')).toEqual([])
    // un nombre con saltos se busca por su primera línea (T728)
    expect(rows('session:"agente: ajustar"')).toEqual(['la-haus/ai-mobile-app#917'])
    expect(rows('session:nadie')).toEqual([])
    // sin saber de las sesiones (sin pulse-termd), tampoco
    expect(rows('session:current', { panes: [] })).toEqual([])
    expect(parse('session:')).toEqual([])
  })

  test('el autocompletado: la clave, el atajo y current con las sesiones que tienen cards', () => {
    const c = complete('', 0, snapshot(), DEFAULTS, NOW, sessions) as any
    expect(c.options.find((o: any) => o.label === 'session:current').side).toBe('Esta sesión · 1')
    const v = complete('session:', 8, snapshot(), DEFAULTS, NOW, sessions) as any
    expect(v.title).toBe('Sesión')
    // T728: un nombre con saltos se ofrece en una línea
    expect(v.options.map((o: any) => o.label)).toEqual([
      'current',
      '"ia-flow 88"',
      'lh',
      '"Agente: ajustar"',
    ])
    const typed = complete('session:ia', 10, snapshot(), DEFAULTS, NOW, sessions) as any
    expect(typed.options[0]).toMatchObject({
      label: '"ia-flow 88"',
      value: 'session:"ia-flow 88" ',
    })
  })
})

test('oneLine: la primera línea con algo, sin control (T728)', () => {
  expect(oneLine('\nAgente: hola\r\n\n1. tags')).toBe('Agente: hola')
  expect(oneLine('a\u0007b')).toBe('a b')
  expect(oneLine(' \n ')).toBe('')
})
