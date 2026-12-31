/** El texto de un PRD en su pregunta: qué se muestra y con qué huella se comprueba que es el que Julián vio. Puro. */
import { createHash } from 'node:crypto'

/** `hash`: la del texto completo. `text`: lo que se guarda para mostrarlo; `cut`, si no es todo. */
export type Prd = { hash: string; text: string; cut?: true }

/** Lo más que cabe en un detalle: guardar más no sirve. */
const KEEP = 4000

export const PRD_CHANGED = 'El PRD cambió desde que te lo mostré: éste es el de ahora.'

/** `t` hasta `max`, sin partir un emoji por la mitad (pulse-termd rechazaría el pedido). */
export const cutAt = (t: string, max: number): string =>
  t.length <= max ? t : t.slice(0, Math.max(0, max)).replace(/[\ud800-\udbff]$/, '')

export function prdOf(body: string): Prd {
  const all = body.replace(/\r\n/g, '\n').trim()
  const hash = createHash('sha256').update(all).digest('hex')
  return { hash, text: cutAt(all, KEEP), ...(all.length > KEEP ? { cut: true as const } : {}) }
}

/** El PRD en `room` caracteres: entero o, si no cabe, dicho y con el link. */
export function prdDetail(prd: Prd, url: string, room: number): string {
  const text = prd.text || 'El issue no tiene texto.'
  if (!prd.cut && text.length <= room) return text
  const more = `…\n\nEl PRD no cabe entero aquí. Completo: ${url}`
  return cutAt(text, room - more.length) + more
}
