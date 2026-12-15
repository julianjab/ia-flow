import { describe, expect, test } from 'bun:test'

import { DEFAULTS } from '../src/config.js'
import { ballOf, buildCards, mergeOrder } from '../src/model/cards.js'
import { diff } from '../src/model/events.js'
import { usd } from '../src/model/format.js'
import { emptySnapshot, explainSentence, type Snapshot } from '../src/model/snapshot.js'
import {
  agentOptions,
  askRequest,
  DOUBT_TEXT_WAIT_MS,
  desiredAsks,
  noticeFor,
  planFor,
} from '../src/pulse/asks.js'
import { annotation, indicators, phase, target } from '../src/pulse/custodia.js'
import { runnerView } from '../src/view/runner.js'
import { detail, epic, inbox, NOW, tasks } from './fixtures.js'

function snapshot(): Snapshot {
  const t = tasks()
  const details = new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))
  return {
    ...emptySnapshot('http://runner'),
    at: NOW,
    runner: { url: 'http://runner', live: true, slow: false, version: '0.41.2' },
    cards: buildCards(t, inbox(), details),
    epics: { 'acme/subscriptions#2440': epic() },
    explains: { 'acme/lh-seller#4858': 'El implementer salió con ci_failed 3 veces seguidas.' },
  }
}

const card = (s: Snapshot, ref: string) => s.cards.find((c) => c.ref === ref)!

describe('la pelota', () => {
  test('cada card dice quién la tiene', () => {
    const s = snapshot()
    expect(ballOf(card(s, 'acme/subscriptions#2452')).text).toBe('tú: PRD')
    expect(ballOf(card(s, 'acme/lh-seller#4861')).text).toBe('tú: merge')
    expect(ballOf(card(s, 'julianjab/ia-flow#88')).text).toBe('tú: duda implementer')
    expect(ballOf(card(s, 'acme/lh-seller#4858')).text).toBe('nadie · ci_failed sin reintento')
    expect(ballOf(card(s, 'acme/ai-mobile-app#917')).text).toBe('runner: refiner')
  })

  test('el costo de una card suma sus ejecuciones', () => {
    expect(usd(card(snapshot(), 'acme/lh-seller#4858').cost_usd)).toBe('US$ 4,45')
  })

  test('el orden de merge de la épica respeta blocked_by', () => {
    const order = mergeOrder(epic()).map((c) => c.ref)
    expect(order.indexOf('acme/lh-seller#4858')).toBeLessThan(
      order.indexOf('acme/ai-mobile-app#917'),
    )
  })
})

describe('los eventos', () => {
  test('sin lectura anterior no sale nada', () => {
    expect(diff(null, snapshot().cards, { card_usd: 5 })).toEqual([])
  })

  test('una card que pasa a esperar un merge publica needs_you y pr_ready; una que se va, done', () => {
    const before = snapshot().cards.map((c) =>
      c.ref === 'acme/lh-seller#4861'
        ? { ...c, kind: 'review' as const, group: 'run' as const }
        : c,
    )
    const after = snapshot().cards.filter((c) => c.ref !== 'acme/subscriptions#2452')
    const types = diff(before, after, { card_usd: 5 }).map((e) => `${e.type} ${e.ref}`)
    expect(types).toContain('ia-flow.card.needs_you acme/lh-seller#4861')
    expect(types).toContain('ia-flow.card.pr_ready acme/lh-seller#4861')
    expect(types).toContain('ia-flow.card.done acme/subscriptions#2452')
  })

  test('pasar el tope de costo publica ia-flow.cost una vez', () => {
    const before = snapshot().cards
    const after = before.map((c) => (c.ref === 'acme/lh-seller#4861' ? { ...c, cost_usd: 6 } : c))
    expect(diff(before, after, { card_usd: 5 }).map((e) => e.type)).toEqual(['ia-flow.cost'])
    expect(diff(after, after, { card_usd: 5 })).toEqual([])
  })

  test('un CI rojo nuevo publica ci_red', () => {
    const before = snapshot().cards
    const after = before.map((c) =>
      c.ref === 'acme/lh-seller#4858' ? { ...c, last: { ...c.last!, id: 'otro' } } : c,
    )
    expect(diff(before, after, { card_usd: 5 }).map((e) => e.type)).toContain('ia-flow.card.ci_red')
  })
})

const LATER = 'Lo veo después'

describe('las preguntas', () => {
  test('una por decisión, con la key de la card y desde cuándo espera', () => {
    const asks = desiredAsks(snapshot())
    expect(asks.map((a) => a.kind).sort()).toEqual(['doubt', 'merge', 'prd'])
    const prd = asks.find((a) => a.kind === 'prd')!
    expect(prd.options).toEqual(['Aprobar', 'Pedir cambios…', 'Lo veo después'])
    expect(prd.recommended).toBe(0)
    expect(prd.key).toStartWith('iaflow:prd:acme/subscriptions#2452:')
    const req = askRequest(prd)
    expect(req.owner).toBe('iaflow')
    expect(req.lane).toBe('now')
    expect(req.source).toEqual({ kind: 'runner', label: 'ia-flow', icon: 'runner' })
    expect(req.detail_kind).toBe('prd')
    const merge = askRequest(desiredAsks(snapshot()).find((a) => a.kind === 'merge')!)
    expect(merge.confirms).toEqual([
      { option: 0, text: '¿Mergear lh-seller#4861 a main? Squash, y se borra la rama.' },
    ])
  })

  test('la duda trae las opciones del agente y «Otra respuesta»', () => {
    expect(agentOptions('¿Qué uso?\n1. Exponencial con jitter\n2. Lineal cada 30 s')).toEqual([
      'Exponencial con jitter',
      'Lineal cada 30 s',
    ])
    const doubt = desiredAsks(snapshot()).find((a) => a.kind === 'doubt')!
    expect(doubt.options).toEqual(['Exponencial con jitter', 'Lineal cada 30 s', 'Otra respuesta'])
    expect(planFor(doubt, { option: 1, text: 'Lineal cada 30 s' })).toEqual({
      do: 'action',
      ref: 'julianjab/ia-flow#88',
      action: 'answer_and_unblock',
      comment: 'Lineal cada 30 s',
    })
    expect(planFor(doubt, { text: 'usa el de la lib' })).toMatchObject({
      action: 'answer_and_unblock',
      comment: 'usa el de la lib',
    })
  })

  test('el merge nunca corre sin confirmación', () => {
    const merge = desiredAsks(snapshot()).find((a) => a.kind === 'merge')!
    expect(merge.confirms?.[0]).toBe('¿Mergear lh-seller#4861 a main? Squash, y se borra la rama.')
    const first = planFor(merge, { option: 0, text: 'Mergear…' })
    expect(first.do).toBe('ask')
    if (first.do !== 'ask') return
    expect(first.spec.options).toEqual(['Cancelar', 'Mergear'])
    expect(planFor(first.spec, { option: 0, text: 'Cancelar' })).toEqual({
      do: 'nothing',
    })
    expect(planFor(first.spec, { option: 1, text: 'Mergear' })).toMatchObject({ action: 'merge' })
    // creada con confirms (ask_lane): sólo la ventana, que confirma antes, mergea en un paso
    const lane = { ...merge, confirm_in_ask: true }
    expect(planFor(lane, { option: 0, text: 'Mergear…', where: 'window' })).toMatchObject({
      action: 'merge',
    })
    for (const where of ['cli', 'phone', 'pulse-agent', undefined])
      expect(planFor(lane, { option: 0, text: 'Mergear…', where }).do).toBe('ask')
  })

  test('«Lo veo después» no contesta: pide volver a preguntar en «pueden esperar»', () => {
    const asks = desiredAsks(snapshot())
    // la duda con opciones del agente no ofrece «Lo veo después»; sin ellas sí
    const doubt = { ...asks.find((x) => x.kind === 'doubt')!, options: ['Contestar…', LATER] }
    for (const a of [
      asks.find((x) => x.kind === 'prd')!,
      asks.find((x) => x.kind === 'merge')!,
      doubt,
    ]) {
      const i = a.options.indexOf(LATER)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(planFor(a, { option: i, text: LATER, where: 'window' })).toEqual({
        do: 'later',
      })
      expect(planFor(a, { text: 'lo veo después' })).toEqual({ do: 'later' })
      expect(askRequest(a).lane).toBe('now')
      expect(askRequest({ ...a, lane: 'later' }).lane).toBe('later')
    }
  })

  test('un texto libre igual a una opción cuenta como esa opción', () => {
    const prd = desiredAsks(snapshot()).find((a) => a.kind === 'prd')!
    expect(planFor(prd, { text: 'aprobar' })).toMatchObject({ action: 'approve_prd' })
    expect(planFor(prd, { text: 'Pedir cambios' }).do).toBe('ask')
    // «Otra respuesta» se publica como comentario y la card no se mueve (T645)
    expect(planFor(prd, { text: 'falta el caso sin teléfono' })).toEqual({
      do: 'action',
      ref: prd.ref,
      action: 'comment',
      comment: 'falta el caso sin teléfono',
    })
  })

  test('«Pedir cambios» con el texto la devuelve a Refine con el comentario', () => {
    const prd = desiredAsks(snapshot()).find((a) => a.kind === 'prd')!
    const changes = planFor(prd, { option: 1, text: 'Pedir cambios' })
    if (changes.do !== 'ask') throw new Error('esperaba la segunda pregunta')
    expect(planFor(changes.spec, { text: 'sin teléfono, que falle' })).toEqual({
      do: 'action',
      ref: prd.ref,
      action: 'back_to_refine',
      comment: 'sin teléfono, que falle',
    })
    expect(planFor(changes.spec, { option: 0, text: 'Lo escribo en GitHub' })).toEqual({
      do: 'nothing',
    })
  })

  test('comentar avisa qué pasó', () => {
    expect(noticeFor('comment', 'acme/subscriptions#2452', { ok: true, message: '' }).title).toBe(
      'Comentado · subscriptions#2452',
    )
  })

  test('aprobar avisa qué pasó', () => {
    expect(
      noticeFor('approve_prd', 'acme/subscriptions#2452', { ok: true, message: '' }).title,
    ).toBe('Aprobado · subscriptions#2452 pasa a Build')
    expect(noticeFor('merge', 'acme/lh-seller#4861', { ok: false, message: 'conflicto' })).toEqual({
      title: 'No se pudo mergear lh-seller#4861: conflicto',
      tone: 'bad',
    })
  })
})

describe('la custodia', () => {
  test('la custodia gana; si no hay, la ★ del grupo', () => {
    const panes = [
      { id: 'pulse-1', group: 'otro', owners: { user: { meta: { lead: true } } } },
      { id: 'pulse-2', group: 'pulse-term', owners: { user: { meta: { lead: true } } } },
    ]
    expect(target(panes, 'pulse-term')).toEqual({ pane: 'pulse-2', custodia: false })
    expect(
      target([...panes, { id: 'pulse-9', owners: { iaflow: { meta: { role: 'custodia' } } } }], ''),
    ).toEqual({
      pane: 'pulse-9',
      custodia: true,
    })
  })

  test('✋ N y ▶ N, o uno solo si el runner cae', () => {
    const s = snapshot()
    const ind = indicators(s, NOW)
    expect(ind.needs?.text).toBe('✋ 3')
    expect(ind.running?.text).toBe('▶ 1')
    expect(ind.runner).toBeNull()
    const down = indicators(
      { ...s, runner: { ...s.runner, live: false, down_since: NOW - 60_000 } },
      NOW,
    )
    expect(down.runner).toMatchObject({ text: 'runner caído', tone: 'bad' })
    expect(down.needs).toBeNull()
    const meta = annotation(s, true, NOW)
    expect((meta.summary as any).text).toBe(phase(s))
    expect(meta.icon).toEqual({ glyph: '▤', name: 'runner' })
  })
})

describe('la vista', () => {
  test('Activas: épicas arriba, después Review, Build, Refined, Refine', () => {
    const v = runnerView({ snap: snapshot(), query: '', cfg: DEFAULTS, now: NOW }) as any
    expect(v.v).toBe(1)
    expect(v.sections.map((s: any) => s.label)).toEqual([
      'Épicas',
      'Review',
      'Build',
      'Refined',
      'Refine',
    ])
    expect(v.summary.counts.map((c: any) => c.text)).toContain('3 te necesitan')
    const build = v.sections.find((s: any) => s.label === 'Build')
    expect(build.rows[0].id).toBe('julianjab/ia-flow#88') // lo tuyo primero
    const merge = v.sections.find((s: any) => s.label === 'Review').rows[0]
    expect(merge.actions[0]).toMatchObject({ id: 'merge', confirm: { button: 'Mergear' } })
    const stuck = build.rows.find((r: any) => r.id === 'acme/lh-seller#4858')
    expect(stuck.detail.md).toContain('Por qué no corrió:')
    expect(stuck.detail.md).toContain('Ejecuciones · 4 · US$ 4,45:')
    expect(stuck.chips.map((c: any) => c.text)).toContain('épica 4/5')
    expect(JSON.stringify(v).length).toBeLessThan(128 * 1024)
  })

  test('is:failed e is:today (lo que eran Falló y Hoy)', () => {
    const fallo = runnerView({
      snap: snapshot(),
      query: 'is:failed',
      cfg: DEFAULTS,
      now: NOW,
    }) as any
    expect(fallo.sections[0].rows.map((r: any) => r.id)).toEqual(['acme/lh-seller#4858'])
    expect(fallo.sections[0].rows[0].sub).toStartWith('✗ ci_failed ×3 · Build')
    const s = {
      ...snapshot(),
      done_today: [{ ref: 'a/b#1', title: 'Hecha', url: 'https://x', at: NOW - 1000, pr: 1 }],
    }
    const hoy = runnerView({ snap: s, query: 'is:today', cfg: DEFAULTS, now: NOW }) as any
    expect(hoy.sections[0].rows[0].sub).toStartWith('✓ mergeado')
  })

  test('ancha: el orden del tablero y layout board', () => {
    const v = runnerView({
      snap: snapshot(),
      query: '',
      cfg: DEFAULTS,
      now: NOW,
      width: 880,
    }) as any
    expect(v.layout).toBe('board')
    expect(v.sections.map((s: any) => s.label)).toEqual([
      'Épicas',
      'Refine',
      'Refined',
      'Build',
      'Review',
      'Done hoy',
    ])
  })

  test('runner caído: aviso arriba y badge en rojo', () => {
    const s = snapshot()
    const v = runnerView({
      snap: { ...s, runner: { ...s.runner, live: false, down_since: NOW - 4 * 60_000 } },
      query: '',
      cfg: DEFAULTS,
      now: NOW,
    }) as any
    expect(v.notices[0].text).toStartWith('El runner de ia-flow no contesta hace 4 min')
    expect(v.badge).toEqual({ dot: 'bad', hint: 'el runner no contesta' })
  })

  test('el porqué en una frase', () => {
    expect(
      explainSentence('El implementer salió con ci_failed', {
        ref: 'a/b#1',
        event: { type: 'x', summary: {} },
        source: 'last_event',
        decisions: [
          { pipeline_id: 'p', source_id: 's', verdict: 'mismatch', reason: 'maxRuns alcanzado' },
        ],
      }),
    ).toBe('El implementer salió con ci_failed; ninguna pipeline la toma: maxRuns alcanzado.')
  })
})

describe('una duda sin su texto (T652)', () => {
  const doubtOf = (agent_said: string | undefined, sinceMin: number) => {
    const snap = snapshot()
    const card = snap.cards.find((c) => c.ref === 'julianjab/ia-flow#88')!
    card.agent_said = agent_said
    card.since = new Date(snap.at - sinceMin * 60_000).toISOString()
    return desiredAsks(snap).filter((a) => a.kind === 'doubt')
  }

  test('recién llegada no se pregunta: puede ser el runner lento', () => {
    expect(doubtOf(undefined, 1)).toEqual([])
    expect(doubtOf('  ', 1)).toEqual([])
  })

  test('pasado el rato se pregunta diciendo que falta, con otra key y sin la frase vacía', () => {
    const [d] = doubtOf(undefined, DOUBT_TEXT_WAIT_MS / 60_000 + 1)
    expect(d?.key).toEndWith(':sin-texto')
    expect(d?.detail).toContain('el runner todavía no la mandó')
    expect(d?.detail).not.toContain('tiene una duda')
    expect(d?.options).toEqual(['Contestar…', 'Lo veo después'])
    expect(d?.recommended).toBeUndefined()
  })

  test('cuando llega la duda la key vuelve a la de siempre, con sus opciones', () => {
    const [d] = doubtOf('¿Qué backoff uso?\n1. Exponencial\n2. Lineal', 30)
    expect(d?.key.endsWith(':sin-texto')).toBe(false)
    expect(d?.detail).toContain('¿Qué backoff uso?')
    expect(d?.options).toEqual(['Exponencial', 'Lineal', 'Otra respuesta'])
  })
})

describe('agentOptions · sólo las opciones de una pregunta (T292)', () => {
  const ask864 = [
    'No puedo seguir: el push de la rama falla porque al token le falta el permiso `workflows`.',
    '',
    'Lo que hice:',
    '- build(bundler): add parallel_tests to the bundle',
    '- Lock editado a mano.',
    '- fix(ci): pin ruby 3.3',
    '',
    '¿Me das el permiso `workflows` para el token o prefieres que no toque el workflow?',
  ].join('\n')

  test('las viñetas de lo que hizo el agente no son opciones', () => {
    expect(agentOptions(ask864)).toEqual([])
  })

  test('la lista que sigue a una pregunta sí, aunque haya otra lista antes', () => {
    const said = `${ask864}\n1. Das el permiso\n2. Sin tocar el workflow`
    expect(agentOptions(said)).toEqual(['Das el permiso', 'Sin tocar el workflow'])
  })

  test('un encabezado «Opciones:» abre la lista, y la lista termina en la primera línea que no es ítem', () => {
    expect(
      agentOptions('Hay dos caminos.\n**Opciones:**\n- A rápido\n- B seguro\n\nGracias\n- C'),
    ).toEqual(['A rápido', 'B seguro'])
  })

  test('sin opciones la duda ofrece contestar y no recomienda nada', () => {
    const snap = snapshot()
    const card = snap.cards.find((c) => c.agent_said?.startsWith('¿Qué backoff'))!
    card.agent_said = ask864
    const doubt = desiredAsks(snap).find((a) => a.kind === 'doubt' && a.ref === card.ref)!
    expect(doubt.options).toEqual(['Contestar…', 'Lo veo después'])
    expect(doubt.recommended).toBeUndefined()
  })
})
