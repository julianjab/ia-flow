/**
 * El asistente en las preguntas (pulse-term/T1176): una respuesta escrita que la pregunta no sabe usar no se
 * pierde (clara → la acción; ambigua → otra pregunta; el asistente falla → vuelve con «Reintentar»), y el merge
 * con request changes lo dice y se formula antes de preguntar. Sin red: el asistente es de mentira.
 */
import { describe, expect, test } from 'bun:test'

import { changesRequested, parsePrView } from '../src/daemon/prfacts.js'
import { PulseSync } from '../src/daemon/pulse-sync.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import {
  type AskSpec,
  desiredAsks,
  LATER,
  type PrFacts,
  planFor,
  RETRY,
} from '../src/pulse/asks.js'
import {
  type AssistReply,
  framed,
  parseVerdict,
  planFromRead,
  readPrompt,
  replyOf,
} from '../src/pulse/assist.js'
import type { AskEvent, PulseLink } from '../src/pulse/link.js'
import { detail, epic, inbox, NOW, tasks } from './fixtures.js'

const REF = 'acme/lh-seller#4861'
const CHANGES: PrFacts = { state: 'OPEN', approvals: 0, changes_requested: ['ana'] }

function snapshot(): Snapshot {
  const t = tasks()
  for (const x of t.tasks)
    if (x.ref === REF) x.actions = ['merge', 'comment', 'rerun_review', 'stop']
  return {
    ...emptySnapshot('http://runner'),
    at: NOW,
    runner: { url: 'http://runner', live: true, slow: false },
    cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
    epics: { 'acme/subscriptions#2440': epic() },
    explains: {},
  }
}

const mergeAsk = (facts: PrFacts = { state: 'OPEN' }): AskSpec =>
  desiredAsks(snapshot(), { [REF]: facts }).find((a) => a.kind === 'merge')!

const said = (v: unknown): AssistReply => ({ ok: true, text: `Listo:\n${JSON.stringify(v)}` })

describe('una respuesta escrita va al asistente', () => {
  test('el merge con texto libre ya no termina en nada', () => {
    const merge = mergeAsk()
    expect(planFor(merge, { text: 'Tiene request changes' })).toEqual({
      do: 'assist',
      text: 'Tiene request changes',
      from: merge,
    })
    // T1180: en un PRD o una duda también lo lee el asistente antes de publicar nada
    const prd = desiredAsks(snapshot()).find((a) => a.kind === 'prd')!
    expect(planFor(prd, { text: 'falta el caso offline' })).toMatchObject({
      do: 'assist',
      from: prd,
    })
    const doubt = desiredAsks(snapshot()).find((a) => a.kind === 'doubt')!
    expect(planFor(doubt, { text: 'usa el de la lib' })).toMatchObject({
      do: 'assist',
      from: doubt,
    })
  })

  test('PRD: claro para el issue, se publica tal cual; si no, no se publica', () => {
    const prd = desiredAsks(snapshot()).find((a) => a.kind === 'prd')!
    expect(readPrompt(prd, 'falta el caso offline')).toContain('la acción es comment')
    const clear = said({
      understood: 'comentario',
      sure: 'yes',
      action: 'comment',
      comment: 'otra versión',
    })
    expect(planFromRead(prd, 'falta el caso offline', clear, undefined, 9)).toEqual({
      do: 'action',
      ref: prd.ref,
      action: 'comment',
      comment: 'falta el caso offline',
      by: 'assistant',
    })
    const unclear = said({
      understood: 'te pregunta algo',
      sure: 'no',
      action: 'none',
      options: [],
    })
    const plan = planFromRead(prd, 'dime cómo va el CI', unclear, undefined, 9)
    expect(plan.do).toBe('ask')
    if (plan.do === 'ask') expect(plan.spec.detail).toContain('Entendí: te pregunta algo')
    const failed = planFromRead(
      prd,
      'dime cómo va el CI',
      { ok: false, reason: 'timeout' },
      undefined,
      9,
    )
    if (failed.do !== 'ask') throw new Error('esperaba la pregunta de reintento')
    expect(failed.spec.kind).toBe('assist_failed')
    expect(failed.spec.options[0]).toBe(RETRY)
    expect(failed.spec.detail).toContain('dime cómo va el CI')
    // el campo de «Pedir cambios…» sigue en la que vuelve: escribir ahí no pasa por el asistente
    expect(failed.spec.notes).toEqual([null, ...prd.notes!])
    expect(
      planFor(failed.spec, { option: 2, text: 'Pedir cambios…', note: 'falta X' }),
    ).toMatchObject({ action: 'back_to_refine', comment: 'falta X' })
  })

  test('duda: la respuesta clara se publica tal cual; si no, no se publica', () => {
    const doubt = desiredAsks(snapshot()).find((a) => a.kind === 'doubt')!
    expect(readPrompt(doubt, 'usa el de la lib')).toContain('la acción es answer_and_unblock')
    const clear = said({ understood: 'responde', sure: 'yes', action: 'answer_and_unblock' })
    expect(planFromRead(doubt, 'usa el de la lib', clear, undefined, 9)).toMatchObject({
      do: 'action',
      action: 'answer_and_unblock',
      comment: 'usa el de la lib',
      by: 'assistant',
    })
    const order = said({ understood: 'una orden para otra cosa', sure: 'no', action: 'none' })
    expect(planFromRead(doubt, 'corre los tests', order, undefined, 9).do).toBe('ask')
    // la segunda pregunta («La escribo en GitHub») también pasa por el asistente
    const doubtText = planFor(doubt, { option: 2, text: 'Otra respuesta' })
    if (doubtText.do !== 'ask') throw new Error('esperaba la segunda pregunta')
    expect(planFor(doubtText.spec, { text: 'usa el de la lib' })).toMatchObject({ do: 'assist' })
    expect(doubtText.spec.actions).toEqual(doubt.actions)
  })

  describe('la segunda vuelta no publica a ciegas', () => {
    const ORIGINAL = 'usa el de la lib'
    const doubt = () => desiredAsks(snapshot()).find((a) => a.kind === 'doubt')!
    const unsure = said({ understood: 'el backoff de la lib', sure: 'no', action: 'none' })
    /** Contesta `text` a la que vuelve tras `first`, y lo que sale con lo que dijo el asistente. */
    const second = (first: AssistReply, text: string, reply: AssistReply, from = doubt()) => {
      const again = planFromRead(from, ORIGINAL, first, undefined, 1)
      if (again.do !== 'ask') throw new Error('esperaba que repreguntara')
      const read = planFor(again.spec, { text })
      if (read.do !== 'assist') throw new Error('esperaba al asistente')
      return planFromRead(read.from, read.text, reply, read.before, 2)
    }
    const answered = (v: object) =>
      said({ understood: 'responde', sure: 'yes', action: 'answer_and_unblock', ...v })

    test('si lo último confirma, se publica la respuesta original tal cual', () => {
      const yes = answered({ confirms: 'yes', comment: 'Sí, usa el de la librería.' })
      const plan = {
        do: 'action',
        ref: doubt().ref,
        action: 'answer_and_unblock',
        comment: ORIGINAL,
        by: 'assistant',
      }
      expect(second(unsure, 'sí, esa es la respuesta', yes)).toEqual(plan as never)
      // también si la primera vez el asistente falló y no llegó a leerla
      const failed: AssistReply = { ok: false, reason: 'timeout' }
      expect(second(failed, 'sí, esa es la respuesta', yes)).toEqual(plan as never)
    })

    test('si completa, cambia o no se sabe, muestra el texto entero y pide confirmar', () => {
      const draft = 'Usa el de la lib, con un tope de 30 s.'
      const plan = second(
        unsure,
        'y con tope de 30 s',
        answered({ confirms: 'no', comment: draft }),
      )
      if (plan.do !== 'ask') throw new Error('esperaba la confirmación')
      const ask = plan.spec
      expect(ask.kind).toBe('publish')
      expect(ask.detail).toContain(`> ${draft}`)
      expect(ask.options).toEqual(['Publicar', 'Corregir…'])
      expect(planFor(ask, { option: 0, text: 'Publicar' })).toEqual({
        do: 'action',
        ref: ask.ref,
        action: 'answer_and_unblock',
        comment: draft,
      })
      // corregir se lee con todo lo escrito y el texto mostrado; vacío, la pregunta vuelve
      const fix = planFor(ask, { option: 1, text: 'Corregir…', note: 'mejor 60 s' })
      if (fix.do !== 'assist') throw new Error('esperaba al asistente')
      expect(fix.before).toEqual([ORIGINAL, 'y con tope de 30 s'])
      expect(readPrompt(fix.from, fix.text, fix.before)).toContain(`> ${draft}`)
      expect(planFor(ask, { option: 1, text: 'Corregir…' })).toEqual({ do: 'later' })
      // con más de una respuesta antes, un «sí» no dice a cuál: se muestra
      expect(
        planFromRead(fix.from, 'sí', answered({ confirms: 'yes' }), fix.before, 3),
      ).toMatchObject({ do: 'ask', spec: { kind: 'publish' } })
      // sin `confirms` ni texto del asistente, lo que se muestra es todo lo que escribió
      const bare = second(unsure, 'y con tope', answered({}))
      expect(bare).toMatchObject({ do: 'ask', spec: { kind: 'publish' } })
      if (bare.do === 'ask') expect(bare.spec.detail).toContain(`> ${ORIGINAL}\n> \n> y con tope`)
    })

    test('en un PRD, otra acción con comentario también se muestra antes', () => {
      const prd = desiredAsks(snapshot()).find((a) => a.kind === 'prd')!
      const back = said({
        understood: 'devolverlo',
        sure: 'yes',
        action: 'back_to_refine',
        comment: 'Falta el caso offline.',
      })
      expect(second(unsure, 'devuélvelo con eso', back, prd)).toMatchObject({
        do: 'ask',
        spec: { kind: 'publish', choices: [{ action: 'back_to_refine' }, null] },
      })
    })

    test('una opción para el issue que vino sin texto lleva y muestra lo que escribió', () => {
      const options = [{ label: 'Responder eso', action: 'answer_and_unblock' }]
      const reply = said({ understood: '…', sure: 'no', action: 'none', options, recommend: 1 })
      const plan = planFromRead(doubt(), ORIGINAL, reply, undefined, 1)
      if (plan.do !== 'ask') throw new Error('esperaba que repreguntara')
      expect(plan.spec.detail).toContain(`«Responder eso» publica:\n> ${ORIGINAL}`)
      expect(plan.spec.recommended).toBe(0)
      expect(planFor(plan.spec, { option: 0, text: 'Responder eso' })).toMatchObject({
        action: 'answer_and_unblock',
        comment: ORIGINAL,
      })
    })

    test('un texto que no cabe entero no se ofrece para publicar', () => {
      const plan = second(unsure, 'x'.repeat(5000), answered({}))
      if (plan.do !== 'ask') throw new Error('esperaba la confirmación')
      expect(plan.spec.options).toEqual(['Corregir…'])
      expect(plan.spec.detail!.length).toBeLessThanOrEqual(4000)
    })

    test('el pedido lleva la respuesta original y pide decir si lo último sólo la confirma', () => {
      const p = readPrompt(doubt(), 'sí, esa es la respuesta', [ORIGINAL])
      expect(p).toContain(`> ${ORIGINAL}`)
      expect(p).toContain('"confirms": "yes|no"')
      expect(readPrompt(doubt(), ORIGINAL)).not.toContain('"confirms"')
    })
  })

  test('el pedido lleva la pregunta, sus opciones, el contexto, lo escrito y las acciones de la card', () => {
    const p = readPrompt(mergeAsk(), 'Tiene request changes')
    expect(p).toContain('¿Mergeo lh-seller#4861')
    expect(p).toContain('1. Mergear…\n2. Lo veo después')
    expect(p).toContain('PR: https://github.com/acme/lh-seller/pull/4861')
    expect(p).toContain('> Tiene request changes')
    expect(p).toContain('- comment:')
    expect(p).toContain('- later:')
    expect(p).not.toContain('- approve_prd:')
  })

  test('clara: corre la acción que pide, dicha como del asistente', () => {
    const plan = planFromRead(
      mergeAsk(),
      'Tiene request changes',
      said({
        understood: 'Que atienda los cambios que pidió ana antes de mergear',
        sure: 'yes',
        action: 'comment',
        comment: 'Atiende los cambios que pidió @ana en el review.',
      }),
      undefined,
      1,
    )
    expect(plan).toEqual({
      do: 'action',
      ref: REF,
      action: 'comment',
      comment: 'Atiende los cambios que pidió @ana en el review.',
      by: 'assistant',
    })
  })

  test('clara y es mergear: pasa por la confirmación de siempre, nunca directo', () => {
    const plan = planFromRead(
      { ...mergeAsk(), confirm_in_ask: true },
      'dale, mergea',
      said({ understood: 'Mergear', sure: 'yes', action: 'merge' }),
      undefined,
      7,
    )
    expect(plan.do).toBe('ask')
    if (plan.do !== 'ask') return
    expect(plan.spec.kind).toBe('merge_confirm')
    expect(plan.spec.options).toEqual(['Cancelar', 'Mergear'])
    expect(plan.spec.key).toEndWith(':assist-7:confirm')
  })

  test('una acción que la card no ofrece no corre aunque esté seguro', () => {
    const v = parseVerdict(
      JSON.stringify({ understood: 'aprobar', sure: 'yes', action: 'approve_prd' }),
      mergeAsk(),
    )
    expect(v?.action).toBeUndefined()
  })

  test('ambigua: vuelve a preguntar con lo que entendió, lo que propone y las de antes', () => {
    const merge = mergeAsk()
    const plan = planFromRead(
      merge,
      'Tiene request changes',
      said({
        understood: 'Que el PR tiene cambios pedidos',
        sure: 'no',
        action: 'none',
        options: [
          { label: 'Devolver a Build', action: 'comment', comment: 'Atiende el review de @ana.' },
          { label: 'Revisar otra vez', action: 'rerun_review' },
          { label: 'Inventada', action: 'borrar_todo' },
        ],
        recommend: 1,
      }),
      undefined,
      5,
    )
    expect(plan.do).toBe('ask')
    if (plan.do !== 'ask') return
    const again = plan.spec
    expect(again.kind).toBe('assist')
    expect(again.key).toBe(`${merge.key}:assist-5`)
    expect(again.detail).toStartWith('Entendí: Que el PR tiene cambios pedidos')
    expect(again.options).toEqual(['Devolver a Build', 'Revisar otra vez', 'Mergear…', LATER])
    expect(again.recommended).toBe(0)
    // dice el texto que publicaría, no sólo el rótulo
    expect(again.detail).toContain('«Devolver a Build» publica:\n> Atiende el review de @ana.')
    // la propuesta corre su acción con su comentario
    expect(planFor(again, { option: 0, text: 'Devolver a Build' })).toEqual({
      do: 'action',
      ref: REF,
      action: 'comment',
      comment: 'Atiende el review de @ana.',
    })
    // «Mergear…» de la de antes pasa por su confirmación, con una key nueva
    const m = planFor(
      { ...again, confirm_in_ask: true },
      { option: 2, text: 'Mergear…', where: 'window' },
    )
    expect(m).toMatchObject({
      do: 'ask',
      spec: { kind: 'merge_confirm', key: `${again.key}:confirm` },
    })
    expect(planFor(again, { option: 3, text: LATER })).toEqual({ do: 'later' })
    // y otra respuesta escrita se lee otra vez, con la de antes
    expect(planFor(again, { text: 'que lo arregle el implementer' })).toEqual({
      do: 'assist',
      text: 'que lo arregle el implementer',
      from: merge,
      before: ['Tiene request changes'],
    })
  })

  test('si el asistente falla, lo escrito vuelve con «Reintentar» y no se pierde', () => {
    const merge = mergeAsk()
    const plan = planFromRead(
      merge,
      'Tiene request changes',
      { ok: false, reason: 'rate_limit' },
      undefined,
      9,
    )
    expect(plan.do).toBe('ask')
    if (plan.do !== 'ask') return
    const failed = plan.spec
    expect(failed.kind).toBe('assist_failed')
    expect(failed.options).toEqual([RETRY, 'Mergear…', LATER])
    expect(failed.recommended).toBe(0)
    expect(failed.detail).toContain('Escribiste: «Tiene request changes»')
    expect(failed.detail).toContain('límite de uso')
    expect(planFor(failed, { option: 0, text: RETRY })).toEqual({
      do: 'assist',
      text: 'Tiene request changes',
      from: merge,
      before: undefined,
    })
    expect(planFor(failed, { option: 1, text: 'Mergear…' })).toMatchObject({
      do: 'ask',
      spec: { kind: 'merge_confirm' },
    })
    expect(planFor(failed, { option: 2, text: LATER })).toEqual({ do: 'later' })
    // sin el JSON pedido también vuelve
    expect(planFromRead(merge, 'x', { ok: true, text: 'no sé' }, undefined, 9)).toMatchObject({
      spec: { kind: 'assist_failed' },
    })
  })

  test('replyOf lee lo que imprime pulse-agent ask --json', () => {
    expect(replyOf(0, '{"ok":true,"text":"hola","rounds":1}')).toEqual({ ok: true, text: 'hola' })
    expect(replyOf(1, '{"ok":false,"error":"…","reason":"timeout"}')).toEqual({
      ok: false,
      reason: 'timeout',
    })
    expect(replyOf(3, '')).toEqual({ ok: false, reason: 'busy' })
  })
})

describe('el merge con request changes', () => {
  test('changesRequested: el último review de cada uno, sin contar comentarios', () => {
    expect(
      changesRequested([
        { state: 'CHANGES_REQUESTED', author: { login: 'ana' } },
        { state: 'COMMENTED', author: { login: 'ana' } },
        { state: 'CHANGES_REQUESTED', author: { login: 'beto' } },
        { state: 'APPROVED', author: { login: 'beto' } },
      ]),
    ).toEqual(['ana'])
    expect(parsePrView({ state: 'OPEN', reviews: [] }).changes_requested).toBeUndefined()
  })

  test('la pregunta sale igual, lo dice en el detalle y pide formularla', () => {
    const merge = mergeAsk(CHANGES)
    expect(merge.options).toEqual(['Mergear…', LATER])
    expect(merge.detail?.split('\n')[0]).toBe('Tiene request changes de @ana')
    expect(merge.unclear).toContain('Tiene request changes de @ana')
    // sin request changes es clara: no se le pregunta al asistente
    expect(mergeAsk().unclear).toBeUndefined()
  })

  test('formulada: lo que entendió arriba y sus opciones antes de «Lo veo después»', () => {
    const merge = mergeAsk(CHANGES)
    const f = framed(
      merge,
      said({
        understood: '@ana pidió validar el CDN nuevo antes de mergear.',
        options: [
          { label: 'Devolver a Build', action: 'comment', comment: 'Atiende el review de @ana.' },
          { label: 'Mergear igual', action: 'merge' },
        ],
        recommend: 1,
      }),
    )
    expect(f.unclear).toBeUndefined()
    expect(f.key).toBe(merge.key)
    expect(f.detail).toStartWith(
      '@ana pidió validar el CDN nuevo antes de mergear.\n\nTiene request changes de @ana',
    )
    expect(f.options).toEqual(['Mergear…', 'Devolver a Build', LATER])
    expect(f.confirms).toEqual([merge.confirms?.[0] ?? null, null, null])
    expect(f.recommended).toBe(1)
    expect(planFor(f, { option: 1, text: 'Devolver a Build' })).toMatchObject({ action: 'comment' })
    expect(planFor(f, { option: 0, text: 'Mergear…' })).toMatchObject({
      spec: { kind: 'merge_confirm' },
    })
    // si el asistente no pudo, sale como estaba
    const plain = framed(merge, { ok: false, reason: 'timeout' })
    expect(plain.unclear).toBeUndefined()
    expect(plain.options).toEqual(['Mergear…', LATER])
  })
})

/** Un pulse-termd de mentira que guarda cada pregunta y deja contestarlas. */
function fakeTermd() {
  const asks: Array<{ id: string; key: string; state: string; req: any }> = []
  const notices: any[] = []
  const link = {
    up: true,
    features: ['ask_lane'],
    panes: async () => [],
    annotate: async () => ({}),
    asks: async () => asks,
    notice: async (n: unknown) => notices.push(n),
    ask: async (req: { key: string }) => {
      const same = asks.find((a) => a.key === req.key)
      if (same) return same
      const a = { id: `ask-${asks.length + 1}`, key: req.key, state: 'open', req }
      asks.push(a)
      return a
    },
    unask: async () => ({}),
  }
  return { link: link as unknown as PulseLink, asks, notices }
}

function syncWith(link: PulseLink, facts: PrFacts, replies: AssistReply[]) {
  const prompts: string[] = []
  const ran: Array<[string, string, string | undefined]> = []
  const s = new PulseSync(link, {
    asksPath: null,
    enabled: () => true,
    group: () => '',
    runAction: async (ref, action, comment) => {
      ran.push([ref, action, comment])
      return { ok: true, message: '' }
    },
    prFacts: async (ref) => (ref === REF ? facts : undefined),
    afterAction: () => {},
    log: () => {},
    assist: async (p) => {
      prompts.push(p)
      return replies.shift() ?? { ok: false, reason: 'timeout' }
    },
  })
  return { s, prompts, ran }
}

const answer = (a: { id: string; key: string }, text: string): AskEvent =>
  ({
    ...a,
    owner: 'iaflow',
    state: 'answered',
    answer: { text },
    answered: { where: 'window' },
  }) as AskEvent

const settle = () => new Promise((r) => setTimeout(r, 0))

describe('PulseSync con el asistente', () => {
  test('una pregunta clara no llama al asistente', async () => {
    const { link, asks } = fakeTermd()
    const { s, prompts } = syncWith(link, { state: 'OPEN' }, [])
    await s.sync(snapshot(), NOW)
    await settle()
    expect(asks.some((a) => a.key.startsWith(`iaflow:merge:${REF}:`))).toBe(true)
    expect(prompts).toEqual([])
  })

  test('con request changes se formula una vez; la respuesta escrita se lee y corre', async () => {
    const { link, asks, notices } = fakeTermd()
    const { s, prompts, ran } = syncWith(link, CHANGES, [
      said({
        understood: '@ana pidió cambios.',
        options: [{ label: 'Devolver a Build', action: 'comment', comment: 'Atiende el review.' }],
      }),
      said({
        understood: 'Devolverlo',
        sure: 'yes',
        action: 'comment',
        comment: 'Atiende a @ana.',
      }),
    ])
    await s.sync(snapshot(), NOW)
    await settle()
    await s.sync(snapshot(), NOW)
    await settle()
    const merges = asks.filter((a) => a.key.startsWith(`iaflow:merge:${REF}:`))
    expect(merges.length).toBe(1)
    expect(prompts.length).toBe(1)
    expect(merges[0]!.req.options).toEqual(['Mergear…', 'Devolver a Build', LATER])

    await s.onAsk(answer(merges[0]!, 'Tiene request changes'))
    expect(prompts.length).toBe(2)
    expect(prompts[1]).toContain('> Tiene request changes')
    expect(ran).toEqual([[REF, 'comment', 'Atiende a @ana.']])
    expect(notices[0].title).toStartWith('El asistente leyó tu respuesta: Comentado')
  })

  test('si el asistente falla, sale la pregunta con «Reintentar» y lo escrito', async () => {
    const { link, asks } = fakeTermd()
    const { s, ran } = syncWith(link, { state: 'OPEN' }, [{ ok: false, reason: 'timeout' }])
    await s.sync(snapshot(), NOW)
    const merge = asks.find((a) => a.key.startsWith(`iaflow:merge:${REF}:`))!
    await s.onAsk(answer(merge, 'Tiene request changes'))
    expect(ran).toEqual([])
    const failed = asks.find((a) => a.req.meta.kind === 'assist_failed')!
    expect(failed.req.options).toEqual([RETRY, 'Mergear…', LATER])
    expect(failed.req.detail).toContain('Tiene request changes')
  })
})
