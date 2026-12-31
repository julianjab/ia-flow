/**
 * Las preguntas a Julián (`ask` de pulse-term, docs/protocol.md «Preguntas para la persona»): una
 * por card que espera una decisión suya — aprobar el PRD, mergear, contestar la duda del agente — y
 * qué hacer con cada respuesta. Van sin panel, con `owner: "iaflow"`, y su `key` es la card y desde
 * cuándo espera: si el daemon se reinicia no se duplican, y si la card vuelve a esperar más tarde,
 * es otra pregunta. Puro.
 *
 * Van con `lane`, `source`, `detail_kind` y `confirms` (feature `ask_lane` de pulse-termd). Si el
 * daemon no la anuncia, o la respuesta no llega de la ventana (que confirma con `confirms`), la
 * confirmación del merge es una segunda pregunta («¿Mergear #4861 a main?»): el merge nunca corre
 * con un solo toque.
 *
 * Una respuesta escrita que la pregunta no sabe usar (la de un merge, por ejemplo) no se pierde: `planFor` la manda
 * al asistente (`assist`, `assist.ts`), que la lee con la pregunta y hace lo que pide o vuelve a preguntar. Una
 * pregunta que no queda clara (`unclear`) la formula el asistente antes de mandarla.
 */
import { ballOf, type Card, short } from '../model/cards.js'
import { clip } from '../model/format.js'
import type { Snapshot } from '../model/snapshot.js'

export const OWNER = 'iaflow'

export type PrFacts = {
  /** El estado del PR en GitHub (`OPEN`, `MERGED`, `CLOSED`): uno que no está abierto no se pregunta (T661). */
  state?: string
  checks?: { passed: number; total: number }
  approvals?: number
  additions?: number
  deletions?: number
  files?: number
  /** Quiénes tienen su último review en «changes requested» (pulse-term/T1176). */
  changes_requested?: string[]
}

export type AskKind =
  | 'prd'
  | 'prd_changes'
  | 'merge'
  | 'merge_confirm'
  | 'doubt'
  | 'doubt_text'
  | 'assist'
  | 'assist_failed'
  | 'publish'

/** Lo que corre una opción propuesta por el asistente: una acción del runner (con su comentario) o `later`. */
export type Choice = { label: string; action: string; comment?: string }

/** Lo que Julián escribió y a qué pregunta, en las que vuelven del asistente (`assist`, `assist_failed`, `publish`). */
export type Said = { text: string; from: AskSpec; before?: string[] }

export type AskSpec = {
  key: string
  ref: string
  kind: AskKind
  title: string
  detail?: string
  options: string[]
  recommended?: number
  link?: string
  /** Por opción, la pregunta de confirmación (sólo el merge). */
  confirms?: (string | null)[]
  detail_kind?: 'prd' | 'pr' | 'text'
  detail_data?: Record<string, unknown>
  /** Se fija al crearla: pulse-termd tenía `ask_lane`, así que la ventana confirma con `confirms`. */
  confirm_in_ask?: boolean
  /** Cuándo hace falta (`ask_lane`): sin él, `now`. «Lo veo después» la vuelve a hacer en `later`. */
  lane?: 'now' | 'later'
  /** Las acciones que el runner ofrece en la card: las únicas que puede proponer el asistente. */
  actions?: string[]
  /** Lo que el asistente lee además del detalle: la etapa, el issue, el PR. */
  context?: string
  /** Por qué la pregunta no queda clara así: el asistente la formula antes de mandarla. Sin él, no se le pregunta. */
  unclear?: string
  /** Por opción, lo que corre si la propuso el asistente; `null`, la regla de su `kind`. */
  choices?: (Choice | null)[]
  /** Por opción, el rótulo del campo que abre para escribir (`ask_note`): lo escrito es el comentario. */
  notes?: (string | null)[]
  /** De qué trata, y con qué palabras de `ref_done` se retira sola (`ask_close_when`). */
  refs?: AskRef[]
  close_when?: string[]
  said?: Said
}

/** Una respuesta: `option` (índice, con lo escrito en su campo en `note`) o `text`, y por dónde llegó (`answered.where`: window, cli, phone…). */
export type AnswerIn = { option?: number; text: string; note?: string; where?: string }

/** Lo que se hace al contestar. */
export type Plan =
  | { do: 'action'; ref: string; action: string; comment?: string; by?: 'assistant' }
  | { do: 'ask'; spec: AskSpec }
  | { do: 'later' }
  /** Leer lo escrito con el asistente (`assist.ts`): `from` es la pregunta a la que se contestó. */
  | { do: 'assist'; text: string; from: AskSpec; before?: string[] }
  | { do: 'nothing'; note?: string }

export const LATER = 'Lo veo después'
const OTHER = 'Otra respuesta'
const ANSWER = 'Contestar…'
const CHANGES = 'Pedir cambios…'
const ANSWER_NOTE = 'Tu respuesta al agente'
const CHANGES_NOTE = 'Qué cambios pides'
export const RETRY = 'Reintentar'

export function keyOf(kind: AskKind, c: Pick<Card, 'ref' | 'since'>): string {
  return `iaflow:${kind}:${c.ref}:${c.since}`
}

/** De qué trata una pregunta (`Ref` de pulse-termd): el PR o el issue, como los nombra pulse-github. */
export type AskRef = { kind: 'gh'; id: string; url: string }

const issueRef = (c: Card): AskRef => ({ kind: 'gh', id: c.ref, url: c.url })

/** El PR de la card, que puede estar en otro repo que su issue; sin PR, el issue. */
function prRef(c: Card): AskRef {
  if (!c.pr) return issueRef(c)
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(c.pr.url)
  return { kind: 'gh', id: m ? `${m[1]}#${m[2]}` : `${c.repo}#${c.pr.number}`, url: c.pr.url }
}

/** Lo que una pregunta de seguimiento hereda: de qué trata y qué la retira. */
export function about(from: AskSpec): Pick<AskSpec, 'link' | 'refs' | 'close_when'> {
  return { link: from.link, refs: from.refs, close_when: from.close_when }
}

/** Si los checks del PR dejan mergear: sin checks (o sin saberlo), sí; con alguno pendiente o en
 *  rojo, no. El runner ya no ofrece el merge con el CI a medias, pero su lectura del board puede
 *  ir un minuto atrás de la de `gh`, y un push reinicia el CI con `reviewed` puesto. */
export function checksGreen(f: PrFacts | undefined): boolean {
  return !f?.checks || f.checks.passed >= f.checks.total
}

function prSummary(f: PrFacts | undefined): string {
  if (!f) return ''
  const parts: string[] = []
  if (f.checks)
    parts.push(
      `Checks: ${f.checks.passed} de ${f.checks.total}${f.checks.passed === f.checks.total ? ' ✓' : ''}`,
    )
  if (f.approvals !== undefined) parts.push(`Aprobaciones: ${f.approvals}`)
  if (f.additions !== undefined && f.deletions !== undefined)
    parts.push(
      `+${f.additions} −${f.deletions}${f.files !== undefined ? ` en ${f.files} archivos` : ''}`,
    )
  return parts.join(' · ')
}

export function mergeConfirm(c: Pick<Card, 'ref'>): string {
  return `¿Mergear ${short(c.ref)} a main? Squash, y se borra la rama.`
}

/**
 * Cuánto se espera la duda del agente (`agent_said`) antes de preguntar sin ella: con el runner lento o caído
 * (ENOTFOUND, timeouts) la card llega sin el detalle, y una pregunta que sólo dice «tiene una duda» no sirve
 * (pulse-term T652).
 */
export const DOUBT_TEXT_WAIT_MS = 5 * 60_000

/** Las preguntas que tienen que estar abiertas ahora. */
export function desiredAsks(snap: Snapshot, prFacts: Record<string, PrFacts> = {}): AskSpec[] {
  const out: AskSpec[] = []
  for (const c of snap.cards) {
    const ball = ballOf(c)
    if (ball.ask === 'prd' && c.actions.includes('approve_prd')) {
      out.push({
        key: keyOf('prd', c),
        ref: c.ref,
        kind: 'prd',
        title: clip(`¿Apruebo el PRD de «${c.title}»?`, 200),
        detail: clip(c.description ?? c.why ?? '', 3800) || undefined,
        options: ['Aprobar', CHANGES, LATER],
        recommended: 0,
        notes: [null, CHANGES_NOTE, null],
        link: c.url,
        refs: [issueRef(c)],
        close_when: ['closed'],
        detail_kind: 'prd',
        detail_data: { ref: c.ref, url: c.url },
        actions: c.actions,
        context: contextOf(c),
      })
    } else if (ball.ask === 'merge' && c.actions.includes('merge')) {
      const facts = prFacts[c.ref]
      // el PR ya se mergeó o se cerró (el runner todavía no se enteró): no hay nada que preguntar (T661)
      if (facts?.state && facts.state !== 'OPEN') continue
      // con checks pendientes o en rojo no se pregunta: vuelve cuando terminen en verde
      if (!checksGreen(facts)) continue
      const changes = facts?.changes_requested?.length
        ? `Tiene request changes de ${facts.changes_requested.map((u) => `@${u}`).join(', ')}`
        : ''
      const lines = [
        changes,
        prSummary(facts),
        c.why ?? '',
        'Después: sube a producción con el próximo deploy.',
      ]
      out.push({
        key: keyOf('merge', c),
        ref: c.ref,
        kind: 'merge',
        title: clip(`¿Mergeo ${short(c.ref)} «${c.title}»?`, 200),
        detail: lines.filter(Boolean).join('\n'),
        options: ['Mergear…', LATER],
        recommended: 0,
        link: c.pr?.url ?? c.url,
        refs: [prRef(c)],
        close_when: ['merged', 'closed'],
        confirms: [mergeConfirm(c), null],
        detail_kind: 'pr',
        detail_data: { ref: c.ref, pr: c.pr?.number ?? null, ...(facts ?? {}) },
        actions: c.actions,
        context: contextOf(c),
        // con request changes, «Mergear…» y «Lo veo después» no cubren lo que suele tocar: devolverlo
        ...(changes
          ? { unclear: `${changes} y las opciones son sólo mergear o verlo después.` }
          : {}),
      })
    } else if (
      (ball.ask === 'doubt' || ball.ask === 'prerequisite') &&
      c.actions.includes('answer_and_unblock')
    ) {
      const agent = c.last?.agent_id ?? 'el agente'
      const title = clip(`Duda de ${agent} en ${short(c.ref)}: ${c.title}`, 200)
      const said = c.agent_said?.trim()
      if (!said) {
        // sin la duda todavía: un rato, nada; después, una pregunta que lo dice, con otra key, que se cambia sola
        // por la de la duda cuando llegue (la sync retira la que ya no hace falta y abre la nueva)
        const since = Date.parse(c.since)
        if (!Number.isNaN(since) && snap.at - since < DOUBT_TEXT_WAIT_MS) continue
        out.push({
          key: `${keyOf('doubt', c)}:sin-texto`,
          ref: c.ref,
          kind: 'doubt',
          title,
          detail: `${agent} dejó una duda, pero el runner todavía no la mandó. Léela en GitHub o espera: esta pregunta se cambia por la duda cuando llegue.`,
          options: [ANSWER],
          notes: [ANSWER_NOTE],
          link: c.url,
          refs: [issueRef(c)],
          close_when: ['closed'],
          detail_kind: 'text',
          actions: c.actions,
          context: contextOf(c),
        })
        continue
      }
      // sólo las que el agente declaró (`options` de su salida): de su texto no se saca ninguna
      const opts = c.agent_options ?? []
      out.push({
        key: keyOf('doubt', c),
        ref: c.ref,
        kind: 'doubt',
        title,
        detail: clip(said, 3800),
        options: opts.length ? [...opts, OTHER] : [ANSWER],
        ...(opts.length
          ? {
              recommended: 0,
              // por su índice: una que diga «Lo veo después» es una respuesta como las demás
              choices: [
                ...opts.map((o) => ({ label: o, action: 'answer_and_unblock', comment: o })),
                null,
              ],
            }
          : {}),
        notes: [...opts.map(() => null), ANSWER_NOTE],
        link: c.url,
        refs: [issueRef(c)],
        close_when: ['closed'],
        detail_kind: 'text',
        actions: c.actions,
        context: contextOf(c),
      })
    }
  }
  return out
}

/** Lo que el asistente lee de la card además del detalle. */
function contextOf(c: Card): string {
  return [c.status ? `Etapa: ${c.status}` : '', `Issue: ${c.url}`, c.pr ? `PR: ${c.pr.url}` : '']
    .filter(Boolean)
    .join('\n')
}

const norm = (t: string) =>
  t
    .replace(/[…*]+$/u, '')
    .trim()
    .toLowerCase()

/** La opción que se eligió: el índice, o un texto libre igual a una opción («Aprobar»). */
export function optionOf(spec: AskSpec, answer: AnswerIn): number | undefined {
  if (answer.option !== undefined && spec.options[answer.option] !== undefined) return answer.option
  const t = norm(answer.text)
  const i = spec.options.findIndex((o) => norm(o) === t)
  return i >= 0 ? i : undefined
}

/**
 * Qué hacer con la respuesta. El merge corre en un paso sólo si la pregunta se creó con
 * `confirms` (`confirm_in_ask`) y la contestó la ventana, que confirma antes; desde la CLI, el
 * teléfono u otro cliente, pasa por una segunda pregunta. Lo escrito que la pregunta no sabe usar
 * va al asistente (`assist`); también lo escrito en un PRD o en una duda, que sólo se publica si es claramente
 * para el issue. Lo del campo de una opción (`note`) no: eligió qué corre, y corre lo que la opción declara.
 */
export function planFor(spec: AskSpec, raw: AnswerIn): Plan {
  const option = optionOf(spec, raw)
  const answer = { ...raw, option }
  const picked = option !== undefined ? spec.options[option] : undefined
  const free = picked === undefined && answer.text.trim() ? answer.text.trim() : undefined
  const ref = spec.ref
  const s = short(ref)
  const note = answer.note?.trim()
  const choice = option !== undefined ? spec.choices?.[option] : undefined
  if (choice) return planChoice(spec, choice, option === undefined ? [] : [option], answer.where)
  const assist = (text: string): Plan => ({ do: 'assist', text, from: spec })
  switch (spec.kind) {
    case 'prd':
      // «Otra respuesta» es un comentario en el issue, sin mover la card (T645): el comentario de
      // una persona ya despierta al pipeline de comentarios. «Pedir cambios» sí la devuelve a Refine.
      if (free) return assist(free)
      if (answer.option === 0) return { do: 'action', ref, action: 'approve_prd' }
      if (picked === LATER) return { do: 'later' }
      if (answer.option === 1 && note)
        return { do: 'action', ref, action: 'back_to_refine', comment: note }
      if (answer.option === 1)
        return {
          do: 'ask',
          spec: {
            key: `${spec.key}:changes`,
            ref,
            kind: 'prd_changes',
            title: `¿Qué cambios pides en el PRD de ${s}?`,
            detail:
              'Escríbelos como respuesta: van como comentario tuyo y la card vuelve a Refine.',
            options: [CHANGES, 'Lo escribo en GitHub'],
            notes: [CHANGES_NOTE, null],
            ...about(spec),
            actions: spec.actions,
            context: spec.context,
          },
        }
      return { do: 'nothing' }
    case 'prd_changes':
      return free ? assist(free) : written(spec, 'back_to_refine', note, option)
    case 'merge':
      if (free) return assist(free)
      if (picked === LATER) return { do: 'later' }
      if (answer.option !== 0) return { do: 'nothing' }
      return planChoice(spec, { label: picked ?? '', action: 'merge' }, [0], answer.where)
    case 'merge_confirm':
      if (free) return assist(free)
      return answer.option === 1 ? { do: 'action', ref, action: 'merge' } : { do: 'nothing' }
    case 'doubt': {
      if (free) return assist(free)
      if (note) return { do: 'action', ref, action: 'answer_and_unblock', comment: note }
      if (picked === OTHER || picked === ANSWER)
        return {
          do: 'ask',
          spec: {
            key: `${spec.key}:text`,
            ref,
            kind: 'doubt_text',
            title: `Tu respuesta sobre ${s}`,
            detail: spec.detail,
            options: [ANSWER, 'La escribo en GitHub'],
            notes: [ANSWER_NOTE, null],
            ...about(spec),
            actions: spec.actions,
            context: spec.context,
          },
        }
      if (picked === LATER) return { do: 'later' }
      if (picked) return { do: 'action', ref, action: 'answer_and_unblock', comment: picked }
      return { do: 'nothing' }
    }
    case 'doubt_text':
      return free ? assist(free) : written(spec, 'answer_and_unblock', note, option)
    case 'assist':
    case 'assist_failed': {
      // las que vuelven del asistente: otra respuesta escrita se lee otra vez, con lo de antes (también si el
      // asistente falló y no lo leyó); «Reintentar» lee lo mismo; una opción de la pregunta de antes corre como ahí, con la key de ésta
      // (la confirmación de un merge es otra pregunta que la de la vez anterior) y sin `where`: el merge pasa
      // por su confirmación
      const said = spec.said
      if (!said) return { do: 'nothing' }
      if (free) return readAgain(said, free)
      if (option === 0 && spec.kind === 'assist_failed')
        return { do: 'assist', text: said.text, from: said.from, before: said.before }
      if (option === undefined || picked === undefined) return { do: 'nothing' }
      const from = { ...said.from, key: spec.key }
      // las de la pregunta de antes van al final, en su orden
      return planFor(from, {
        option: option - (spec.options.length - from.options.length),
        text: picked,
        note,
      })
    }
    case 'publish': {
      // «Publicar» corre por su `choices`; corregir, en su campo o en «Otra respuesta», se lee con todo lo de antes
      const text = free ?? note
      if (spec.said && text) return readAgain(spec.said, text)
      return option !== undefined ? { do: 'later' } : { do: 'nothing' }
    }
  }
}

const readAgain = (said: Said, text: string): Plan => ({
  do: 'assist',
  text,
  from: said.from,
  before: [...(said.before ?? []), said.text],
})

/** La segunda pregunta, la de escribir: lo escrito corre `action`. La opción que abre el campo, contestada sin nada
 *  (el teléfono, un pulse-termd sin `ask_note`), no se pierde: vuelve a preguntarse. */
function written(spec: AskSpec, action: string, text?: string, option?: number): Plan {
  if (text) return { do: 'action', ref: spec.ref, action, comment: text }
  return option !== undefined && spec.notes?.[option] ? { do: 'later' } : { do: 'nothing' }
}

/**
 * Lo que corre una opción: `later`, el merge (con la confirmación de siempre: en un paso sólo si la ventana ya la
 * confirmó con `confirms`) o la acción con su comentario. `option` es su índice en `spec` (vacío: no la eligió
 * Julián, la decidió el asistente, y el merge siempre pregunta).
 */
export function planChoice(
  spec: AskSpec,
  choice: Choice,
  option: number[],
  where?: string,
  by?: 'assistant',
): Plan {
  const ref = spec.ref
  if (choice.action === 'later') return { do: 'later' }
  if (choice.action === 'merge') {
    const i = option[0]
    if (i !== undefined && spec.confirm_in_ask && spec.confirms?.[i] && where === 'window')
      return { do: 'action', ref, action: 'merge' }
    return {
      do: 'ask',
      spec: {
        key: `${spec.key}:confirm`,
        ref,
        kind: 'merge_confirm',
        title: mergeConfirm({ ref }),
        options: ['Cancelar', 'Mergear'],
        ...about(spec),
      },
    }
  }
  return {
    do: 'action',
    ref,
    action: choice.action,
    ...(choice.comment ? { comment: choice.comment } : {}),
    ...(by ? { by } : {}),
  }
}

/** El aviso de lo que pasó («Aprobado · #2452 pasa a Build»). */
export function noticeFor(
  action: string,
  ref: string,
  result: { ok: boolean; message: string },
  by?: 'assistant',
): { title: string; tone: 'ok' | 'bad' } {
  const s = short(ref)
  if (!result.ok)
    return {
      title: clip(`No se pudo ${VERB[action] ?? action} ${s}: ${result.message}`, 120),
      tone: 'bad',
    }
  const done: Record<string, string> = {
    approve_prd: `Aprobado · ${s} pasa a Build`,
    merge: `Mergeado · ${s}`,
    back_to_refine: `Devuelto a Refine · ${s}`,
    answer_and_unblock: `Contestado · ${s} vuelve a su etapa`,
    comment: `Comentado · ${s}`,
  }
  const title = done[action] ?? `${action} · ${s}`
  return { title: by ? `El asistente leyó tu respuesta: ${title}` : title, tone: 'ok' }
}

const VERB: Record<string, string> = {
  approve_prd: 'aprobar el PRD de',
  merge: 'mergear',
  back_to_refine: 'devolver',
  answer_and_unblock: 'contestar',
  comment: 'comentar en',
}

/** Las que el manifiesto declara una por una; las demás (también las de un proyecto) van en `task_action`. */
const DECLARED = new Set(['approve_prd', 'back_to_refine', 'answer_and_unblock', 'merge'])
/** El tope de `args` de una acción en pulse-termd, en bytes de su JSON. */
const ARGS_MAX = 4096

export type OptionAction = {
  option: number
  action: { id: string; args: Record<string, string> }
}

/**
 * Qué acción del catálogo de pulse-term (`[[actions]]` del manifiesto) corre cada opción. Sale de `planFor`, lo
 * mismo que la corre al contestarla: lo declarado no se puede separar de lo que pasa. Una que no corre nada en el
 * runner («Lo veo después», «Cancelar») no declara ninguna.
 */
export function optionActions(spec: AskSpec): OptionAction[] {
  return spec.options.flatMap((text, option) => {
    const noted = Boolean(spec.notes?.[option])
    const plan = planFor(spec, { option, text, ...(noted ? { note: text } : {}) })
    const merges = plan.do === 'ask' && plan.spec.kind === 'merge_confirm'
    if (plan.do !== 'action' && !merges) return []
    const action = plan.do === 'action' ? plan.action : 'merge'
    // lo de un campo todavía no se escribió
    const comment = plan.do === 'action' && !noted ? plan.comment : undefined
    const declared = DECLARED.has(action)
    const base = { ref: spec.ref, ...(declared ? {} : { action }) }
    const full = comment ? { ...base, comment } : base
    const args = Buffer.byteLength(JSON.stringify(full)) > ARGS_MAX ? base : full
    return [{ option, action: { id: `${OWNER}.${declared ? action : 'task_action'}`, args } }]
  })
}

/** Lo que va en el pedido `ask` de pulse-termd (docs/protocol.md de pulse-term, «Para ordenarla y mostrarla»). */
export function askRequest(spec: AskSpec, features: string[] = []): Record<string, unknown> {
  const confirms = (spec.confirms ?? [])
    .map((text, option) => (text ? { option, text: text.slice(0, 200) } : null))
    .filter((c) => c !== null)
  const notes = (spec.notes ?? [])
    .map((label, option) => (label ? { option, label } : null))
    .filter((n) => n !== null)
  const actions = optionActions(spec)
  return {
    owner: OWNER,
    tag: 'decision',
    class: 'decide',
    key: spec.key,
    title: spec.title,
    ...(spec.detail ? { detail: spec.detail } : {}),
    options: spec.options,
    ...(spec.recommended !== undefined ? { recommended: spec.recommended } : {}),
    ...(spec.link ? { link: spec.link } : {}),
    meta: {
      ref: spec.ref,
      kind: spec.kind,
      ...(spec.detail_data ? { data: spec.detail_data } : {}),
    },
    // ask_lane: un pulse-termd sin esa feature los ignora
    lane: spec.lane ?? 'now',
    source: SOURCE,
    ...(confirms.length ? { confirms } : {}),
    ...(notes.length ? { notes } : {}),
    ...(actions.length ? { option_actions: actions } : {}),
    ...(spec.refs?.length ? { refs: spec.refs } : {}),
    ...(spec.close_when?.length ? { close_when: spec.close_when } : {}),
    ...(spec.detail_kind ? { detail_kind: spec.detail_kind } : {}),
    ...(otherHintInAsk(features) ? { other_hint: OTHER_HINT } : {}),
  }
}

/** Lo que dice el pie de «Otra respuesta» (`ask_other_hint`, 1 a 80 caracteres). */
export const OTHER_HINT = 'La lee el asistente de iaflow'

/** Con `ask_other_hint`, la ventana muestra ese texto en el pie en vez de «Le llega a iaflow». */
export const otherHintInAsk = (features: string[]) => features.includes('ask_other_hint')

export const SOURCE = { kind: 'runner', label: 'ia-flow', icon: 'runner' }

/** Con `ask_lane`, la ventana confirma el merge (`confirms`) antes de contestar la pregunta. */
export const confirmsInAsk = (features: string[]) => features.includes('ask_lane')
