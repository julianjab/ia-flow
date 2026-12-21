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

/** Lo que corre una opción propuesta por el asistente: una acción del runner (con su comentario) o `later`. */
export type Choice = { label: string; action: string; comment?: string }

/** Lo que Julián escribió y a qué pregunta, en las que vuelven del asistente (`assist`, `assist_failed`). */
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
  said?: Said
}

/** Una respuesta: `option` (índice) o `text`, y por dónde llegó (`answered.where`: window, cli, phone…). */
export type AnswerIn = { option?: number; text: string; where?: string }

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
export const RETRY = 'Reintentar'

export function keyOf(kind: AskKind, c: Pick<Card, 'ref' | 'since'>): string {
  return `iaflow:${kind}:${c.ref}:${c.since}`
}

/** Las opciones que el agente dejó en su duda: líneas «1. …», «- …» o «a) …». */
export function agentOptions(said: string | undefined): string[] {
  if (!said) return []
  const out: string[] = []
  for (const line of said.split('\n')) {
    const m = /^\s*(?:\d+[.)]|[-•*]|[a-z]\))\s+(.{2,})$/.exec(line)
    if (m) out.push(clip((m[1] as string).replace(/\*\*/g, ''), 80))
  }
  return out.slice(0, 7)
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
        options: ['Aprobar', 'Pedir cambios…', LATER],
        recommended: 0,
        link: c.url,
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
          options: ['Contestar…', LATER],
          link: c.url,
          detail_kind: 'text',
          actions: c.actions,
          context: contextOf(c),
        })
        continue
      }
      const opts = agentOptions(said)
      out.push({
        key: keyOf('doubt', c),
        ref: c.ref,
        kind: 'doubt',
        title,
        detail: clip(said, 3800),
        options: opts.length ? [...opts, OTHER] : ['Contestar…', LATER],
        recommended: opts.length ? 0 : undefined,
        link: c.url,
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
 * va al asistente (`assist`): «Otra respuesta» en un PRD o en una duda sigue siendo su comentario.
 */
export function planFor(spec: AskSpec, raw: AnswerIn): Plan {
  const option = optionOf(spec, raw)
  const answer = { ...raw, option }
  const picked = option !== undefined ? spec.options[option] : undefined
  const free = picked === undefined && answer.text.trim() ? answer.text.trim() : undefined
  const ref = spec.ref
  const s = short(ref)
  const choice = option !== undefined ? spec.choices?.[option] : undefined
  if (choice) return planChoice(spec, choice, option === undefined ? [] : [option], answer.where)
  const assist = (text: string): Plan => ({ do: 'assist', text, from: spec })
  switch (spec.kind) {
    case 'prd':
      // «Otra respuesta» es un comentario en el issue, sin mover la card (T645): el comentario de
      // una persona ya despierta al pipeline de comentarios. «Pedir cambios» sí la devuelve a Refine.
      if (free) return { do: 'action', ref, action: 'comment', comment: free }
      if (answer.option === 0) return { do: 'action', ref, action: 'approve_prd' }
      if (picked === LATER) return { do: 'later' }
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
            options: ['Lo escribo en GitHub'],
            link: spec.link,
          },
        }
      return { do: 'nothing' }
    case 'prd_changes':
      return free
        ? { do: 'action', ref, action: 'back_to_refine', comment: free }
        : { do: 'nothing' }
    case 'merge':
      if (free) return assist(free)
      if (picked === LATER) return { do: 'later' }
      if (answer.option !== 0) return { do: 'nothing' }
      return planChoice(spec, { label: picked ?? '', action: 'merge' }, [0], answer.where)
    case 'merge_confirm':
      if (free) return assist(free)
      return answer.option === 1 ? { do: 'action', ref, action: 'merge' } : { do: 'nothing' }
    case 'doubt': {
      if (free) return { do: 'action', ref, action: 'answer_and_unblock', comment: free }
      if (picked === OTHER || picked === 'Contestar…')
        return {
          do: 'ask',
          spec: {
            key: `${spec.key}:text`,
            ref,
            kind: 'doubt_text',
            title: `Tu respuesta sobre ${s}`,
            detail: spec.detail,
            options: ['La escribo en GitHub'],
            link: spec.link,
          },
        }
      if (picked === LATER) return { do: 'later' }
      if (picked) return { do: 'action', ref, action: 'answer_and_unblock', comment: picked }
      return { do: 'nothing' }
    }
    case 'doubt_text':
      return free
        ? { do: 'action', ref, action: 'answer_and_unblock', comment: free }
        : { do: 'nothing' }
    case 'assist':
    case 'assist_failed': {
      // las que vuelven del asistente: otra respuesta escrita se lee otra vez (con lo de antes, si ésta ya se
      // leyó); «Reintentar» lee lo mismo; una opción de la pregunta de antes corre como ahí, con la key de ésta
      // (la confirmación de un merge es otra pregunta que la de la vez anterior) y sin `where`: el merge pasa
      // por su confirmación
      const said = spec.said
      if (!said) return { do: 'nothing' }
      const read = spec.kind === 'assist' ? [...(said.before ?? []), said.text] : said.before
      if (free) return { do: 'assist', text: free, from: said.from, before: read }
      if (picked === RETRY && spec.kind === 'assist_failed')
        return { do: 'assist', text: said.text, from: said.from, before: said.before }
      if (picked === undefined) return { do: 'nothing' }
      const from = { ...said.from, key: spec.key }
      return planFor(from, { option: from.options.indexOf(picked), text: picked })
    }
  }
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
        link: spec.link,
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

/** Lo que va en el pedido `ask` de pulse-termd (docs/protocol.md de pulse-term, «Para ordenarla y mostrarla»). */
export function askRequest(spec: AskSpec, features: string[] = []): Record<string, unknown> {
  const confirms = (spec.confirms ?? [])
    .map((text, option) => (text ? { option, text: text.slice(0, 200) } : null))
    .filter((c) => c !== null)
  return {
    owner: OWNER,
    tag: 'decision',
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
    ...(spec.detail_kind ? { detail_kind: spec.detail_kind } : {}),
    ...(otherHintInAsk(features) && readsOther(spec.kind) ? { other_hint: OTHER_HINT } : {}),
  }
}

/** Lo que dice el pie de «Otra respuesta» (`ask_other_hint`, 1 a 80 caracteres). */
export const OTHER_HINT = 'La lee el asistente de iaflow'

/** Con `ask_other_hint`, la ventana muestra ese texto en el pie en vez de «Le llega a iaflow». */
export const otherHintInAsk = (features: string[]) => features.includes('ask_other_hint')

/**
 * Qué preguntas pasan lo escrito por el asistente (`planFor`): el merge y las que vuelven de él. En las demás
 * el texto va directo como comentario en GitHub, así que el pie no lo diría con verdad.
 */
export const readsOther = (kind: AskKind) =>
  kind === 'merge' || kind === 'merge_confirm' || kind === 'assist' || kind === 'assist_failed'

export const SOURCE = { kind: 'runner', label: 'ia-flow', icon: 'runner' }

/** Con `ask_lane`, la ventana confirma el merge (`confirms`) antes de contestar la pregunta. */
export const confirmsInAsk = (features: string[]) => features.includes('ask_lane')
