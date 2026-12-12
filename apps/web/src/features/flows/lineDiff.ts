/**
 * El diff por líneas de un archivo, como lo muestra una PR: cada tramo que cambia con hasta
 * `context` líneas iguales alrededor. Puro; LCS sobre líneas, para archivos de config (cientos de
 * líneas, no miles).
 */

export interface DiffLine {
  kind: 'same' | 'add' | 'del'
  text: string
}

/** Los tramos que cambian, separados donde se saltan líneas iguales. */
export type DiffHunk = DiffLine[]

const lines = (text: string | undefined) =>
  text === undefined || text === '' ? [] : text.replace(/\n$/, '').split('\n')

/** `table[i][j]`: el largo de lo común entre `a[i..]` y `b[j..]`. */
function commonTable(a: string[], b: string[]): number[][] {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  return table
}

export function diffLines(before: string | undefined, after: string | undefined): DiffLine[] {
  const a = lines(before)
  const b = lines(after)
  const lcs = commonTable(a, b)
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i++]! })
      j++
    } else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // Lo que sale va antes que lo que entra, como en una PR.
      out.push({ kind: 'del', text: a[i++]! })
    } else {
      out.push({ kind: 'add', text: b[j++]! })
    }
  }
  return out
}

export function hunks(
  before: string | undefined,
  after: string | undefined,
  context = 3,
): DiffHunk[] {
  const all = diffLines(before, after)
  const near = all.map((_, at) =>
    all.slice(Math.max(0, at - context), at + context + 1).some((line) => line.kind !== 'same'),
  )
  const out: DiffHunk[] = []
  let current: DiffHunk | null = null
  all.forEach((line, at) => {
    if (!near[at]) {
      current = null
      return
    }
    if (!current) {
      current = []
      out.push(current)
    }
    current.push(line)
  })
  return out
}
