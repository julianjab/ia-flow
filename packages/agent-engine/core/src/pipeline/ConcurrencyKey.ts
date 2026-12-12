import type { DomainEvent } from '../events/DomainEvent.js'
import { renderText } from '../template/Template.js'

/** Con qué empieza la clave de una pipeline con `key`: `key:<plantilla>=<valor>`. */
const PREFIX = 'key:'
const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/g

/** La plantilla canónica: sin espacios dentro de `{{ }}` ni en los bordes. `{{ card.id }}` y
 *  `{{card.id}}` son la misma clave. */
export function canonicalKeyTemplate(template: string): string {
  return template.trim().replace(PLACEHOLDER, '{{$1}}')
}

/**
 * La clave de concurrencia de `event` para la plantilla `template`: `key:<plantilla>=<valor>`.
 * Lleva la plantilla para que sólo la compartan pipelines con la MISMA plantilla —
 * `{{issue.number}}` y `{{lead_id}}` que den 2 son claves distintas. Una que no resuelve (el campo
 * no vino) da `event:<id>`: el evento corre solo.
 */
export function concurrencyKey(template: string, event: DomainEvent<any>): string {
  const canonical = canonicalKeyTemplate(template)
  const payload = event.payload
  const root = typeof payload === 'object' && payload !== null ? payload : {}
  const value = renderText(canonical, root).trim()
  return value === '' ? `event:${event.id}` : `${PREFIX}${canonical}=${value}`
}

/**
 * Si `key` (la de una ejecución viva) es la que `event` da con la plantilla que ella misma lleva.
 * No hace falta conocer la pipeline: la plantilla viaja en la clave, y por eso una pausa se
 * encuentra también tras un reinicio, antes de que el engine vuelva a leer las pipelines. Un `=`
 * puede estar en la plantilla o en el valor: se prueba cada corte.
 */
export function keyMatches(key: string, event: DomainEvent<any>): boolean {
  if (!key.startsWith(PREFIX)) return false
  for (let at = key.indexOf('=', PREFIX.length); at !== -1; at = key.indexOf('=', at + 1)) {
    const template = key.slice(PREFIX.length, at)
    if (template.includes('{{') && concurrencyKey(template, event) === key) return true
  }
  return false
}
