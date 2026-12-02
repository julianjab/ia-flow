/** Cómo se escriben montos, duraciones y horas en la vista y los avisos (es-CO, como Runner.html). Puro. */

/** `US$ 14,20`. */
export function usd(n: number): string {
  return `US$ ${n.toFixed(2).replace('.', ',')}`
}

/** `6 min`, `2 h`, `3 d`; menos de un minuto, `ahora`. */
export function span(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000)
  if (min < 1) return 'ahora'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 48) return `${h} h`
  return `${Math.floor(h / 24)} d`
}

/** `hace 3 h`. */
export function ago(iso: string, now: number): string {
  const s = span(now - Date.parse(iso))
  return s === 'ahora' ? s : `hace ${s}`
}

/** `11:02` en la hora local. */
export function hhmm(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Si `iso` es de hoy, en la hora local. */
export function today(iso: string, now: number): boolean {
  return new Date(iso).toDateString() === new Date(now).toDateString()
}

/** Corta por palabra a `max` caracteres, con «…». */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const sp = cut.lastIndexOf(' ')
  return `${sp > max * 0.6 ? cut.slice(0, sp) : cut}…`
}
