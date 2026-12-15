// 7 · Guardar, puro: qué cambia entre la regla guardada y el borrador. «En llano» es una fila por
// cambio (+ agrega, − quita, ~ cambia) en palabras de la App; «YAML» es el diff por líneas.

import { kindOf, type Step, stepLabel } from './steps'

export type ChangeSign = '+' | '-' | '~'

export interface PlainChange {
  sign: ChangeSign
  text: string
}

type Doc = Record<string, unknown>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
const stepsOf = (doc: Doc | null) => (Array.isArray(doc?.do) ? (doc.do as Step[]) : [])

/** Los topes de una regla: la política nombrada y lo que declara suelto. */
const POLICY_KEYS = [
  'policy',
  'maxRuns',
  'ifRunning',
  'ifQueued',
  'ifPaused',
  'interruptOn',
  'exclusive',
  'supersedes',
]

function stepName(step: Step, index: number): string {
  const kind = kindOf(step)
  const what = typeof step[kind] === 'string' && step[kind] ? ` «${step[kind] as string}»` : ''
  return `paso ${index + 1} · ${stepLabel(kind)}${what}`
}

function eventChanges(before: Doc | null, after: Doc): PlainChange[] {
  const was = strings(before?.on)
  const now = strings(after.on)
  return [
    ...now.filter((t) => !was.includes(t)).map((t) => ({ sign: '+' as const, text: `Aviso ${t}` })),
    ...was.filter((t) => !now.includes(t)).map((t) => ({ sign: '-' as const, text: `Aviso ${t}` })),
  ]
}

function stepChanges(before: Doc | null, after: Doc): PlainChange[] {
  const was = stepsOf(before)
  const now = stepsOf(after)
  const out: PlainChange[] = []
  for (let i = 0; i < Math.max(was.length, now.length); i++) {
    const a = was[i]
    const b = now[i]
    if (a && !b) out.push({ sign: '-', text: `Haz: ${stepName(a, i)}` })
    else if (!a && b) out.push({ sign: '+', text: `Haz: ${stepName(b, i)}` })
    else if (a && b && !same(a, b)) out.push({ sign: '~', text: `Haz: ${stepName(b, i)}` })
  }
  return out
}

/** Un cambio de un valor que puede no estar: + si aparece, − si se va, ~ si cambia. */
function presence(before: unknown, after: unknown): ChangeSign {
  if (before === undefined) return '+'
  return after === undefined ? '-' : '~'
}

/** Lo que se compara entero: un `~` (o `+`/`−`) por bloque que cambió. */
function blockChanges(before: Doc, after: Doc): PlainChange[] {
  const out: PlainChange[] = []
  if (!same(before.when, after.when)) out.push({ sign: '~', text: 'Sólo si' })
  if (!same(before.whenText, after.whenText)) {
    out.push({ sign: presence(before.whenText, after.whenText), text: 'IA decide' })
  }
  return out
}

function tailChanges(before: Doc, after: Doc): PlainChange[] {
  const out: PlainChange[] = []
  if (!same(before.outcomes, after.outcomes)) out.push({ sign: '~', text: 'Salidas → pasos' })
  if (POLICY_KEYS.some((key) => !same(before[key], after[key])))
    out.push({ sign: '~', text: 'Topes' })
  if (!same(before.enabled, after.enabled)) {
    out.push({ sign: '~', text: after.enabled === false ? 'Queda sin activar' : 'Queda activa' })
  }
  return out
}

/** Los cambios de una regla, en llano. `before` es `null` para una regla nueva. */
export function plainChanges(before: Doc | null, after: Doc): PlainChange[] {
  if (!before) return [{ sign: '+', text: `Regla nueva «${String(after.name ?? after.id ?? '')}»` }]
  const name: PlainChange[] = same(before.name, after.name)
    ? []
    : [{ sign: '~', text: `Nombre: «${String(after.name ?? '')}»` }]
  return [
    ...name,
    ...eventChanges(before, after),
    ...blockChanges(before, after),
    ...stepChanges(before, after),
    ...tailChanges(before, after),
  ]
}

export interface DiffLine {
  sign: ' ' | '+' | '-'
  text: string
}

/** La tabla de la subsecuencia común más larga: `table[i][j]` para `a[i..]` y `b[j..]`. */
function lcsTable(a: readonly string[], b: readonly string[]): number[][] {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    const row = table[i] as number[]
    const below = table[i + 1] as number[]
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] =
        a[i] === b[j]
          ? (below[j + 1] as number) + 1
          : Math.max(below[j] as number, row[j + 1] as number)
    }
  }
  return table
}

/** El diff por líneas de dos textos (LCS). Las reglas miden decenas de líneas: alcanza. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  const table = lcsTable(a, b)
  const score = (i: number, j: number) => table[i]?.[j] ?? 0
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const common = i < a.length && j < b.length && a[i] === b[j]
    const take = !common && j < b.length && (i >= a.length || score(i, j + 1) >= score(i + 1, j))
    if (common) out.push({ sign: ' ', text: a[i++] as string })
    if (common) j++
    else if (take) out.push({ sign: '+', text: b[j++] as string })
    else out.push({ sign: '-', text: a[i++] as string })
  }
  return out
}
