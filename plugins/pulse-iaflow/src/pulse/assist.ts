/**
 * El asistente de pulse-term en las preguntas (pulse-term/T1176): `pulse-agent ask --read-only --json`, el mismo
 * que usa pulse-flow, sin un LLM propio. Un solo paso para todas las preguntas, en dos momentos:
 *
 * - **Antes de preguntar**, sólo si la pregunta dice por qué no queda clara (`unclear`): propone el detalle y
 *   opciones que cubran el caso (`framePrompt` → `framed`). Una pregunta clara no lo llama.
 * - **Después**, con una respuesta escrita que la pregunta no sabe usar (`planFor` → `assist`): la lee con la
 *   pregunta y, si está seguro, corre lo que pide; si no, vuelve a preguntar con lo que entendió y lo que propone
 *   (`readPrompt` → `planFromRead`). Si falla (timeout, 429), lo escrito vuelve con «Reintentar» (`failedAsk`).
 *
 * Sólo propone acciones que el runner ofrece en la card. El merge nunca corre sin su confirmación. Puro: el I/O
 * es el `Assistant` que se inyecta (`daemon/assistant.ts`).
 */
import { short } from '../model/cards.js'
import { clip } from '../model/format.js'
import { type AskSpec, about, type Choice, type Plan, planChoice, RETRY } from './asks.js'

export type AssistReply = { ok: true; text: string } | { ok: false; reason: string }
/** Le pasa el pedido al asistente y trae lo que dijo, o por qué no pudo. */
export type Assistant = (prompt: string) => Promise<AssistReply>

/** Lo que devolvió, validado: `action` sólo si está seguro. */
export type Verdict = {
  understood: string
  action?: Choice
  options: Choice[]
  /** El índice en `options` de la que recomienda. */
  recommend?: number
}

/** Qué hace cada acción, para el pedido. Una que el runner declara aparte va con su id. */
const DOES: Record<string, string> = {
  merge: 'mergear el PR (squash; a Julián siempre se le confirma antes)',
  comment:
    'comentar en el issue a nombre de Julián; lo lee el pipeline de comentarios (p. ej. el implementador atiende los cambios pedidos)',
  back_to_refine: 'devolver la card a Refine con un comentario',
  approve_prd: 'aprobar el PRD: pasa a Build',
  answer_and_unblock: 'contestar la duda del agente y desbloquear la card',
  rerun_review: 'volver a correr el reviewer',
  rerun_stage: 'volver a correr el pipeline de su etapa',
  retry: 'reintentar la ejecución que falló',
  relaunch: 'relanzar el agente',
  close_pr: 'cerrar el PR sin mergearlo, con un comentario',
  stop: 'parar el agente que corre',
  later: 'nada por ahora: la pregunta vuelve en «pueden esperar»',
}

/** Las que no corren solas aunque esté seguro: se proponen en la pregunta. El merge tiene su confirmación. */
const ASK_FIRST = new Set(['close_pr', 'stop'])
const OPTIONS_MAX = 3

/**
 * Lo que va al issue cuando lo escrito es claramente para él: el comentario del PRD, los cambios que se piden, la
 * respuesta a la duda. Corre con el texto tal cual; si no es claro, no se publica (pulse-term/T1180).
 */
const ISSUE_ANSWER: Partial<Record<AskSpec['kind'], string>> = {
  prd: 'comment',
  prd_changes: 'back_to_refine',
  doubt: 'answer_and_unblock',
  doubt_text: 'answer_and_unblock',
}

const allowed = (spec: AskSpec): string[] => {
  const own = ISSUE_ANSWER[spec.kind]
  return [...new Set([...(spec.actions ?? []), ...(own ? [own] : []), 'later'])]
}

function issueRule(spec: AskSpec): string {
  const own = ISSUE_ANSWER[spec.kind]
  if (!own) return ''
  return `Si lo que escribió es claramente el comentario o la respuesta para el issue, la acción es ${own} (se publica su texto tal cual). Si no es claro que es para el issue (una pregunta a ti, una orden, algo para otra cosa), no se publica en GitHub: sure = no, o ejecuta sólo si está claro con otra de las acciones.`
}

function question(spec: AskSpec): string {
  const opts = spec.options.map((o, i) => `${i + 1}. ${o}`).join('\n')
  return [
    `Pregunta: ${spec.title}`,
    spec.detail ? `Detalle:\n${quote(spec.detail)}` : '',
    `Opciones:\n${opts}`,
    spec.context ?? '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

const quote = (t: string) =>
  t
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')

function actionsText(spec: AskSpec): string {
  return allowed(spec)
    .map((a) => `- ${a}: ${DOES[a] ?? 'una acción del proyecto'}`)
    .join('\n')
}

const SHAPE =
  'Responde sólo un objeto JSON, sin nada antes ni después. Lee el PR o el issue con gh (sólo lectura) si te hace falta: el estado, los reviews, los comentarios. Escribe en español. Un `comment` va a GitHub a nombre de Julián: dilo como lo diría él, corto.'

/** El pedido para leer lo que Julián escribió a `spec` (`before`: lo que escribió en las vueltas de antes). */
export function readPrompt(spec: AskSpec, text: string, before: string[] = []): string {
  return [
    'Eres el asistente de ia-flow en pulse-term. Julián contestó escribiendo a una pregunta de ia-flow, en lugar de elegir una opción. Decide qué quiere que se haga.',
    question(spec),
    before.length ? `Antes escribió:\n${before.map(quote).join('\n\n')}` : '',
    `Lo que escribió ahora:\n${quote(text)}`,
    `Acciones posibles (id: qué hace):\n${actionsText(spec)}`,
    issueRule(spec),
    SHAPE,
    '{"understood": "lo que entendiste, en una frase", "sure": "yes|no", "action": "<id> o none", "comment": "el comentario que lleva la acción, o vacío", "options": [{"label": "rótulo corto", "action": "<id>", "comment": "…"}], "recommend": 1}',
    `sure = yes sólo si lo que pide es claro y es una de las acciones. Si no, sure = no, action = none y propón de 1 a ${OPTIONS_MAX} opciones (recommend: el número de la que recomiendas, desde 1).`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** El pedido para formular una pregunta que no queda clara (`spec.unclear`) antes de mandarla. */
export function framePrompt(spec: AskSpec): string {
  return [
    `Eres el asistente de ia-flow en pulse-term. Ayuda a formular una pregunta para Julián antes de mandársela: así no queda clara (${spec.unclear}).`,
    question(spec),
    `Acciones posibles (id: qué hace):\n${actionsText(spec)}`,
    SHAPE,
    '{"understood": "en una o dos frases, lo que Julián necesita saber para decidir", "options": [{"label": "rótulo corto", "action": "<id>", "comment": "…"}], "recommend": 1}',
    `Hasta ${OPTIONS_MAX} opciones que cubran el caso, sin repetir las que ya tiene (${spec.options.join(', ')}). recommend: el número de la que recomiendas, desde 1, o 0 si ninguna.`,
  ].join('\n\n')
}

/** Lo que imprimió `pulse-agent ask --json` (sale con 3 si no tuvo cupo). */
export function replyOf(code: number, stdout: string): AssistReply {
  try {
    const v = JSON.parse(stdout.trim())
    if (v?.ok === true && typeof v.text === 'string') return { ok: true, text: v.text }
    const why = v?.reason ?? v?.error
    if (typeof why === 'string' && why) return { ok: false, reason: why }
  } catch {}
  return { ok: false, reason: code === 3 ? 'busy' : `salió con ${code}` }
}

const REASONS: Record<string, string> = {
  busy: 'estaba ocupado con otras',
  timeout: 'tardó demasiado',
  rate_limit: 'llegó al límite de uso de su proveedor (429)',
  network: 'no tuvo red',
  unauthorized: 'no tiene credencial',
}

export const reasonText = (r: string) => REASONS[r] ?? `falló (${clip(r, 160)})`

/** Lo que dijo el asistente, validado contra las acciones de `spec`; `null` si no trajo el JSON. */
export function parseVerdict(text: string, spec: AskSpec): Verdict | null {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  if (from < 0 || to < from) return null
  let v: any
  try {
    v = JSON.parse(text.slice(from, to + 1))
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const ok = new Set(allowed(spec))
  const choice = (o: any, label?: string): Choice | undefined => {
    const action = typeof o?.action === 'string' ? o.action.trim() : ''
    const name = clip(String(label ?? o?.label ?? '').trim(), 60)
    if (!ok.has(action) || !name) return undefined
    const comment = typeof o?.comment === 'string' ? clip(o.comment.trim(), 2000) : ''
    return { label: name, action, ...(comment ? { comment } : {}) }
  }
  const understood = clip(String(v.understood ?? '').trim(), 400)
  const options = (Array.isArray(v.options) ? v.options : [])
    .map((o: any) => choice(o))
    .filter((c: Choice | undefined): c is Choice => c !== undefined)
    .slice(0, OPTIONS_MAX)
  const sure = v.sure === 'yes' || v.sure === true
  const action = sure ? choice(v, understood || String(v.action ?? '')) : undefined
  const n = Number(v.recommend)
  return {
    understood,
    ...(action ? { action } : {}),
    options,
    ...(Number.isInteger(n) && n >= 1 && n <= options.length ? { recommend: n - 1 } : {}),
  }
}

/**
 * La pregunta formulada: lo que entendió arriba del detalle y sus opciones antes de la última (la de «Lo veo
 * después» u «Otra respuesta»), así las de siempre guardan su índice y su regla. Si el asistente no pudo, la
 * misma pregunta sin `unclear`: sale igual.
 */
export function framed(spec: AskSpec, reply: AssistReply): AskSpec {
  const { unclear: _, ...plain } = spec
  const v = reply.ok ? parseVerdict(reply.text, spec) : null
  const extra = (v?.options ?? []).filter(
    (o) => o.action !== 'later' && !(o.action === 'merge' && spec.kind === 'merge'),
  )
  if (!v || (!extra.length && !v.understood)) return plain
  const head = spec.options.slice(0, -1)
  const last = spec.options.slice(-1)
  const confirms = spec.confirms
    ? [...spec.confirms.slice(0, -1), ...extra.map(() => null), ...spec.confirms.slice(-1)]
    : undefined
  const rec = v.recommend !== undefined ? extra.indexOf(v.options[v.recommend] as Choice) : -1
  return {
    ...plain,
    detail: [v.understood, spec.detail].filter(Boolean).join('\n\n'),
    options: [...head, ...extra.map((o) => o.label), ...last],
    choices: [...head.map(() => null), ...extra, ...last.map(() => null)],
    ...(confirms ? { confirms } : {}),
    // con algo que no cubrían las de siempre, la recomendada es la suya (o ninguna)
    recommended: rec >= 0 ? head.length + rec : undefined,
  }
}

/** Los campos de las opciones de antes, corridos: escribir en uno sigue siendo un camino sin el asistente. */
const notesAfter = (n: number, from: AskSpec): Pick<AskSpec, 'notes'> =>
  from.notes ? { notes: [...Array<null>(n).fill(null), ...from.notes] } : {}

/** La que vuelve si el asistente falló: lo escrito, por qué, y «Reintentar» con las opciones de antes. */
export function failedAsk(
  from: AskSpec,
  text: string,
  reason: string,
  before: string[] | undefined,
  now: number,
): AskSpec {
  return {
    key: `${from.key}:assist-${now}`,
    ref: from.ref,
    kind: 'assist_failed',
    title: clip(`No pude leer tu respuesta sobre ${short(from.ref)}`, 200),
    detail: [
      `Escribiste: «${clip(text, 600)}»`,
      `El asistente ${reasonText(reason)}. Reintenta, elige una opción o escribe otra respuesta.`,
      [from.title, from.detail].filter(Boolean).join('\n'),
    ].join('\n\n'),
    options: [RETRY, ...from.options],
    ...notesAfter(1, from),
    recommended: 0,
    ...about(from),
    detail_kind: 'text',
    actions: from.actions,
    said: { text, from, ...(before?.length ? { before } : {}) },
  }
}

/** La que vuelve a preguntar: lo que entendió, lo que propone y las opciones de antes. */
function reask(
  from: AskSpec,
  text: string,
  v: Verdict,
  before: string[] | undefined,
  now: number,
): AskSpec {
  const extra = v.options.filter(
    (o) => o.action !== 'later' && !(o.action === 'merge' && from.kind === 'merge'),
  )
  const rec = v.recommend !== undefined ? extra.indexOf(v.options[v.recommend] as Choice) : -1
  return {
    key: `${from.key}:assist-${now}`,
    ref: from.ref,
    kind: 'assist',
    title: clip(`¿Qué hago con «${clip(text, 60)}» en ${short(from.ref)}?`, 200),
    detail: [
      v.understood ? `Entendí: ${v.understood}` : 'No me quedó claro qué hacer.',
      [from.title, from.detail].filter(Boolean).join('\n'),
    ].join('\n\n'),
    options: [...extra.map((o) => o.label), ...from.options],
    choices: [...extra, ...from.options.map(() => null)],
    ...notesAfter(extra.length, from),
    ...(rec >= 0 ? { recommended: rec } : {}),
    ...about(from),
    detail_kind: 'text',
    actions: from.actions,
    said: { text, from, ...(before?.length ? { before } : {}) },
  }
}

/**
 * Qué hacer con lo que dijo el asistente de lo escrito a `from`: seguro y con una acción que corre sola, la
 * acción (el merge, su confirmación); si no, volver a preguntar; si falló, «Reintentar».
 */
export function planFromRead(
  from: AskSpec,
  text: string,
  reply: AssistReply,
  before: string[] | undefined,
  now: number,
): Plan {
  if (!reply.ok) return { do: 'ask', spec: failedAsk(from, text, reply.reason, before, now) }
  const v = parseVerdict(reply.text, from)
  if (!v)
    return { do: 'ask', spec: failedAsk(from, text, 'no contestó lo que se le pidió', before, now) }
  if (v.action && !ASK_FIRST.has(v.action.action)) {
    // una key propia: la confirmación de un merge es otra pregunta que la de una vez anterior
    const base = { ...from, key: `${from.key}:assist-${now}` }
    // para el issue, se publica lo que escribió, no una versión del asistente
    const own = v.action.action === ISSUE_ANSWER[from.kind]
    return planChoice(
      base,
      own ? { ...v.action, comment: text } : v.action,
      [],
      undefined,
      'assistant',
    )
  }
  return { do: 'ask', spec: reask(from, text, v, before, now) }
}
