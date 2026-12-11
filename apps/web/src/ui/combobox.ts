/**
 * Lo puro del combobox (`Combobox.vue`): qué opciones quedan con lo escrito, en qué grupos y qué
 * parte del título coincide.
 */

/** Una opción de dos líneas: `title` arriba; abajo, `chip`, `keep` (no se corta) y `rest` (se
 *  corta al final). */
export interface ComboOption {
  value: string
  title: string
  chip?: string
  keep?: string
  rest?: string
  /** Encabezado del grupo; las opciones de un grupo van juntas, en el orden en que llegan. */
  group?: string
  disabled?: boolean
  /** Más texto donde buscar, que no se muestra (sinónimos, la descripción completa). */
  terms?: string
}

export interface ComboGroup {
  name: string | undefined
  options: ComboOption[]
}

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Las que contienen cada palabra de `query` (sin tildes ni mayúsculas), en título, línea de abajo
 *  o `terms`; las que la tienen en el título, primero. */
export function filterOptions(options: readonly ComboOption[], query: string): ComboOption[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return [...options]
  const scored: { option: ComboOption; score: number; index: number }[] = []
  options.forEach((option, index) => {
    const title = fold(option.title)
    const all = fold(
      [option.title, option.value, option.chip, option.keep, option.rest, option.terms].join(' '),
    )
    if (!words.every((word) => all.includes(word))) return
    scored.push({ option, score: words.every((word) => title.includes(word)) ? 0 : 1, index })
  })
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((entry) => entry.option)
}

/** Agrupa respetando el orden de aparición de cada grupo. */
export function groupOptions(options: readonly ComboOption[]): ComboGroup[] {
  const groups: ComboGroup[] = []
  for (const option of options) {
    const last = groups.find((group) => group.name === option.group)
    if (last) last.options.push(option)
    else groups.push({ name: option.group, options: [option] })
  }
  return groups
}

/** El título partido en lo que coincide con la primera palabra escrita y lo que no. */
export function highlight(title: string, query: string): { text: string; hit: boolean }[] {
  const word = fold(query).split(/\s+/).find(Boolean)
  if (!word) return [{ text: title, hit: false }]
  const at = fold(title).indexOf(word)
  if (at < 0) return [{ text: title, hit: false }]
  return [
    { text: title.slice(0, at), hit: false },
    { text: title.slice(at, at + word.length), hit: true },
    { text: title.slice(at + word.length), hit: false },
  ].filter((part) => part.text)
}
