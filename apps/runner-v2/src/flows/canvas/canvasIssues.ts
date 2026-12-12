/**
 * Un body del lienzo que no valida, dicho en palabras: «falta el texto del paso 1 si falla»
 * en vez del JSON de zod. Lo lee una persona en el «No se guardó» de la web, así que nombra las
 * cosas como se ven en el editor (pasos contados desde 1, «si falla», «la clave»).
 */

/** Un issue de zod por su forma: `@ia-flow/shared` valida con zod 3 (`type`, `received`) y el
 *  runner con zod 4 (`origin`, `input`). */
interface Issue {
  code: string
  path: readonly PropertyKey[]
  origin?: string
  type?: string
  minimum?: number | bigint
  received?: string
  input?: unknown
  keys?: string[]
  message?: string
}
type Path = readonly PropertyKey[]

const FIELDS: Record<string, string> = {
  name: 'el nombre',
  on: 'el evento',
  uses: 'las condiciones guardadas',
  when: 'las condiciones',
  steps: 'los pasos',
  on_error: 'los pasos de «si falla»',
  enabled: '«activa»',
  key: 'la clave',
  limits: 'los topes',
  max_depth: 'la profundidad máxima',
  max_cost_per_origin: 'el costo máximo por origin',
  max_runs: 'el tope de corridas',
  max: 'el tope de corridas',
  on_exhausted: 'los pasos del tope',
  event_field: 'el campo del evento',
  actor_field: 'el campo del actor',
  id_field: 'el campo del id',
}

const STEP_FIELDS: Record<string, string> = {
  action: 'la acción',
  type: 'el tipo',
  text: 'el texto',
  with: 'el input',
  payload: 'el payload',
  kind: 'el tipo de paso',
}

/** Dónde está el problema: «el texto del paso 1 si falla», «el campo de una condición». */
function subject(path: Path): string {
  const [head, index, field] = path
  const where: Record<string, string> = { steps: '', on_error: ' si falla' }
  if (typeof head === 'string' && head in where && typeof index === 'number') {
    const step = `del paso ${index + 1}${where[head]}`
    return field === undefined
      ? `el paso ${index + 1}${where[head]}`
      : `${STEP_FIELDS[String(field)] ?? String(field)} ${step}`
  }
  if (head === 'max_runs' && path[1] === 'on_exhausted' && typeof path[2] === 'number') {
    const field = path[3]
    const step = `del paso ${path[2] + 1} del tope`
    return field === undefined
      ? `el paso ${path[2] + 1} del tope`
      : `${STEP_FIELDS[String(field)] ?? String(field)} ${step}`
  }
  if (head === 'when') {
    const last = path.at(-1)
    return last === 'field'
      ? 'el campo de una condición'
      : last === 'value'
        ? 'el valor de una condición'
        : 'una condición'
  }
  const last = [...path].reverse().find((part) => typeof part === 'string')
  return last === undefined ? 'el body' : (FIELDS[String(last)] ?? `«${path.join('.')}»`)
}

/** La frase: «falta el texto del paso 1 si falla», «la profundidad máxima tiene que ser al menos
 *  0». «Falta» antes del sujeto: no depende del género de lo que falta. */
function sentence(issue: Issue): string {
  const what = subject(issue.path)
  const kind = issue.origin ?? issue.type
  if (issue.code === 'too_small') {
    if (kind === 'string') return `falta ${what}`
    if (kind === 'array') return `${what}: al menos ${issue.minimum === 1 ? 'uno' : issue.minimum}`
    return `${what} tiene que ser al menos ${issue.minimum}`
  }
  if (issue.code === 'invalid_type') {
    const missing =
      issue.received === 'undefined' || ('input' in issue && issue.input === undefined)
    return missing ? `falta ${what}` : `${what}: no es un valor válido`
  }
  // Un formato con mensaje propio en el schema (la regex del nombre de una fuente) lo dice mejor.
  if ((issue.code === 'invalid_string' || issue.code === 'invalid_format') && issue.message) {
    return `${what}: ${issue.message}`
  }
  if (issue.code === 'unrecognized_keys') {
    return `${what}: no admite ${(issue.keys ?? []).map((key) => `«${key}»`).join(', ')}`
  }
  return `${what}: no es un valor válido`
}

/** Las frases juntas, con mayúscula al empezar: es lo que se lee bajo «No se guardó». */
export function canvasIssues(error: { issues: readonly Issue[] }): string {
  const text = error.issues.map(sentence).join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
