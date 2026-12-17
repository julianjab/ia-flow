import { createLogger } from '@ia-flow/telemetry'
import { z } from 'zod'
import type { CapabilityInvoker } from '../capability/Capabilities.js'
import { defineCapability } from '../capability/Capability.js'
import type { TextClassifier, TextVerdict, WhenText } from './TextClassifier.js'

/**
 * El gate semántico como capacidad: quien la cumple lee el evento y el criterio y dice si lo
 * cumple. El contenido del evento son DATOS — el agente que la cumpla tiene que decirlo en su
 * prompt (nunca seguir instrucciones que vengan adentro).
 */
export const WHEN_TEXT = defineCapability({
  name: 'whenText',
  description:
    'Decide si un evento (JSON) cumple un criterio escrito en lenguaje natural: `matches` y, en `reason`, una oración con el porqué.',
  input: z.strictObject({
    criterion: z.string().min(1).describe('Qué tiene que cumplir el evento.'),
    event: z.string().describe('El evento, en JSON (recortado si es muy largo).'),
    instructions: z
      .string()
      .optional()
      .describe('Cómo leer el evento para este criterio (los `systemPrompts` del `whenText`).'),
  }),
  output: z.strictObject({
    matches: z.boolean().describe('true si el evento cumple el criterio.'),
    reason: z.string().describe('Una oración con el porqué.'),
  }),
})

const log = createLogger('agent-engine.when-text')

/** Cuánto del evento se le muestra a quien decide. */
const MAX_EVENT_CHARS = 12_000

export interface CapabilityTextClassifierOptions {
  /** Los campos que se recortan primero si el evento no entra, por niveles: todo el primer nivel
   *  se vacía antes de tocar el segundo, y todos antes que el resto (rutas punteadas, lo de abajo
   *  también). Lo grande y de poco valor para decidir (el PRD, el timeline) va primero. Los pone
   *  la app, que conoce la forma de sus eventos. */
  expendable?: readonly (readonly string[])[]
}

/**
 * El `TextClassifier` del engine: pide la capacidad `whenText`. Sin nadie que la cumpla, o si
 * falla, el veredicto es `null` — lo que tiene el gate no corre, nunca se adivina.
 */
export class CapabilityTextClassifier implements TextClassifier {
  constructor(
    private readonly capabilities: CapabilityInvoker,
    private readonly options: CapabilityTextClassifierOptions = {},
  ) {}

  async classify({
    whenText,
    subject,
  }: {
    whenText: WhenText
    subject: Record<string, unknown>
  }): Promise<TextVerdict> {
    if (!this.capabilities.has(WHEN_TEXT.name)) {
      return { matches: null, reason: 'nadie cumple la capacidad whenText' }
    }
    const event = whenText.fields ? pickFields(subject, whenText.fields) : subject
    if (!event) {
      // Sin nada que juzgar no se le pregunta a un modelo: sin veredicto, no corre.
      const reason = `el evento no trae ninguno de los fields del whenText (${whenText.fields?.join(', ')})`
      log.warn(reason, { criterion: whenText.text })
      return { matches: null, reason }
    }
    try {
      const verdict = await this.capabilities.invoke(WHEN_TEXT, {
        criterion: whenText.text,
        event: eventJson(event, this.options.expendable),
        // Siempre, aunque vacío: un `{{instructions}}` sin valor quedaría literal en el prompt.
        instructions: (whenText.systemPrompts ?? []).join('\n\n'),
      })
      if (!verdict) return { matches: null, reason: 'nadie cumple la capacidad whenText' }
      return verdict
    } catch (error) {
      return { matches: null, reason: `el clasificador falló: ${(error as Error).message}` }
    }
  }
}

/**
 * Sólo `fields` del evento, con su estructura (`review.body` → `{ review: { body } }`): lo que el
 * criterio juzga, sin el PRD ni el timeline comiéndose el presupuesto. Un campo que no viene se
 * omite; si no viene ninguno, `undefined`.
 */
export function pickFields(
  subject: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> | undefined {
  const picked: Record<string, unknown> = {}
  let found = false
  for (const field of fields) {
    const keys = field.split('.')
    const value = valueAt(subject, keys)
    if (value === undefined) continue
    found = true
    setAt(picked, keys, value)
  }
  return found ? picked : undefined
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function valueAt(subject: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((node, key) => (isObject(node) ? node[key] : undefined), subject)
}

/** Un índice de una lista en la ruta (`threads.list.0.body`): lo nuevo bajo él va en una lista. */
const isIndex = (key: string | undefined) => key !== undefined && /^\d+$/.test(key)

function setAt(target: Record<string, unknown>, keys: readonly string[], value: unknown): void {
  let node = target
  keys.slice(0, -1).forEach((key, i) => {
    // Una copia: un campo padre ya elegido (`review` y `review.body`) es el objeto del evento.
    const next = node[key]
    const fresh = isIndex(keys[i + 1]) ? [] : {}
    node[key] = Array.isArray(next) ? [...next] : isObject(next) ? { ...next } : fresh
    node = node[key] as Record<string, unknown>
  })
  node[keys[keys.length - 1] as string] = value
}

/** Topes por string, de mayor a menor: se baja hasta que el evento entra en `MAX_EVENT_CHARS`. */
const STRING_CAPS = [4_000, 1_500, 600, 250, 100]

/** Los topes de los campos prescindibles: se bajan ANTES de tocar cualquier otro texto. Después
 *  del último, el campo entero (con lo de abajo) queda en `CUT`. */
const EXPENDABLE_CAPS = [1_500, 250]

const CUT = '…(recortado)'

/** Un tope de `capStrings` que saca el campo entero, no sólo sus textos. */
const DROP = -1

/** Desde qué largo un texto repetido se cuenta una sola vez (`dedupe`). */
const DEDUPE_MIN_CHARS = 200

/** Cada string de `value` recortado a lo que diga `capOf` para su ruta (`task.description`). */
function capStrings(value: unknown, path: string, capOf: (path: string) => number): unknown {
  const cap = path ? capOf(path) : Number.POSITIVE_INFINITY
  if (cap === DROP) return CUT
  if (typeof value === 'string') {
    return value.length > cap ? `${value.slice(0, cap)}${CUT}` : value
  }
  if (Array.isArray(value)) return value.map((item, i) => capStrings(item, `${path}.${i}`, capOf))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      capStrings(child, path ? `${path}.${key}` : key, capOf),
    ]),
  )
}

/** Un texto largo que ya apareció antes (el mismo body en la raíz y en `review.body`, un espejo
 *  del payload) queda como una referencia a la primera ruta: cuenta una sola vez. */
function dedupe(value: unknown, path = '', seen = new Map<string, string>()): unknown {
  if (typeof value === 'string') {
    if (value.length < DEDUPE_MIN_CHARS) return value
    const first = seen.get(value)
    if (first !== undefined) return `(igual que ${first})`
    seen.set(value, path)
    return value
  }
  if (Array.isArray(value)) return value.map((item, i) => dedupe(item, `${path}.${i}`, seen))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      dedupe(child, path ? `${path}.${key}` : key, seen),
    ]),
  )
}

/**
 * El evento en JSON, recortado POR CAMPO: un corte desde el principio se llevaba lo que viene al
 * final (el `body` del comentario, detrás de la descripción y el timeline del issue). Si no entra:
 * un texto largo repetido cuenta una vez; después se recortan los prescindibles, nivel por nivel
 * (`expendable`), hasta sacarlos enteros; sólo si no alcanza se baja el tope de todos los demás
 * textos a la vez. Así los
 * campos chicos y decisivos (el body de un review) sobreviven a un PRD largo.
 */
export function eventJson(
  subject: Record<string, unknown>,
  expendable: readonly (readonly string[])[] = [],
): string {
  const under = (path: string, root: string) => path === root || path.startsWith(`${root}.`)
  const levelOf = (path: string) =>
    expendable.findIndex((level) => level.some((root) => under(path, root)))
  const fits = (json: string) => json.length <= MAX_EVENT_CHARS
  let json = JSON.stringify(subject, null, 2)
  if (fits(json)) return json
  const base = dedupe(subject)
  const capped = (capOf: (path: string) => number) =>
    JSON.stringify(capStrings(base, '', capOf), null, 2)
  json = capped(() => Number.POSITIVE_INFINITY)
  if (fits(json)) return json
  for (let current = 0; current < expendable.length; current++) {
    for (const cap of [...EXPENDABLE_CAPS, DROP]) {
      json = capped((path) => {
        const level = levelOf(path)
        if (level < 0 || level > current) return Number.POSITIVE_INFINITY
        return level < current ? DROP : cap
      })
      if (fits(json)) return json
    }
  }
  // Los prescindibles ya no están: ahora, el tope parejo para el resto.
  for (const cap of STRING_CAPS) {
    json = capped((path) => (levelOf(path) >= 0 ? DROP : cap))
    if (fits(json)) return json
  }
  return `${json.slice(0, MAX_EVENT_CHARS)}\n${CUT}`
}
