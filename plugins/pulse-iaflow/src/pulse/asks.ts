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
}

export type AskKind = 'prd' | 'prd_changes' | 'merge' | 'merge_confirm' | 'doubt' | 'doubt_text'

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
}

/** Una respuesta: `option` (índice) o `text`, y por dónde llegó (`answered.where`: window, cli, phone…). */
export type AnswerIn = { option?: number; text: string; where?: string }

/** Lo que se hace al contestar. */
export type Plan =
  | { do: 'action'; ref: string; action: string; comment?: string }
  | { do: 'ask'; spec: AskSpec }
  | { do: 'later' }
  | { do: 'nothing'; note?: string }

const LATER = 'Lo veo después'
const OTHER = 'Otra respuesta'

export function keyOf(kind: AskKind, c: Pick<Card, 'ref' | 'since'>): string {
  return `iaflow:${kind}:${c.ref}:${c.since}`
}

const LIST_ITEM = /^\s*(?:\d+[.)]|[-•*]|[a-z]\))\s+(.{2,})$/
/** Lo que abre una lista de opciones: una pregunta («…?») o un encabezado «Opciones:». */
const OPENS_LIST = /\?[*_\s]*$|^[\s#*_>-]*(?:opciones|alternativas|options)\b[^\n]*$/i

/**
 * Las opciones que el agente dejó en su duda: la lista («1. …», «- …», «a) …») que sigue a una
 * pregunta (una línea que termina en «?») o a un encabezado «Opciones». Cualquier otra lista del texto
 * (el log, lo que ya hizo, los archivos que tocó) no son opciones: sin pregunta, no hay ninguna
 * (ask-864: los commits del agente salían como opciones y la duda real quedaba en el detalle).
 */
export function agentOptions(said: string | undefined): string[] {
  if (!said) return []
  const out: string[] = []
  let open = false
  for (const line of said.split('\n')) {
    const item = LIST_ITEM.exec(line)
    if (item) {
      if (open) out.push(clip((item[1] as string).replace(/\*\*/g, ''), 80))
    } else if (line.trim()) {
      // una lista que ya empezó termina en la primera línea que no es un ítem
      if (out.length > 0 && open) break
      open = OPENS_LIST.test(line.trim())
    }
  }
  return out.slice(0, 7)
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
      })
    } else if (ball.ask === 'merge' && c.actions.includes('merge')) {
      const facts = prFacts[c.ref]
      // el PR ya se mergeó o se cerró (el runner todavía no se enteró): no hay nada que preguntar (T661)
      if (facts?.state && facts.state !== 'OPEN') continue
      const lines = [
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
      })
    }
  }
  return out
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
 * teléfono u otro cliente, pasa por una segunda pregunta.
 */
export function planFor(spec: AskSpec, raw: AnswerIn): Plan {
  const option = optionOf(spec, raw)
  const answer = { ...raw, option }
  const picked = option !== undefined ? spec.options[option] : undefined
  const free = picked === undefined && answer.text.trim() ? answer.text.trim() : undefined
  const ref = spec.ref
  const s = short(ref)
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
      if (picked === LATER) return { do: 'later' }
      if (answer.option !== 0) return { do: 'nothing' }
      if (spec.confirm_in_ask && answer.where === 'window')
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
    case 'merge_confirm':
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
  }
}

/** El aviso de lo que pasó («Aprobado · #2452 pasa a Build»). */
export function noticeFor(
  action: string,
  ref: string,
  result: { ok: boolean; message: string },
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
  return { title: done[action] ?? `${action} · ${s}`, tone: 'ok' }
}

const VERB: Record<string, string> = {
  approve_prd: 'aprobar el PRD de',
  merge: 'mergear',
  back_to_refine: 'devolver',
  answer_and_unblock: 'contestar',
  comment: 'comentar en',
}

/** Lo que va en el pedido `ask` de pulse-termd (docs/protocol.md de pulse-term, «Para ordenarla y mostrarla»). */
export function askRequest(spec: AskSpec): Record<string, unknown> {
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
  }
}

export const SOURCE = { kind: 'runner', label: 'ia-flow', icon: 'runner' }

/** Con `ask_lane`, la ventana confirma el merge (`confirms`) antes de contestar la pregunta. */
export const confirmsInAsk = (features: string[]) => features.includes('ask_lane')
