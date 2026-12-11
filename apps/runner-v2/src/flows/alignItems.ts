/**
 * Cómo pasa una lista de `before` a `after` tocando lo menos posible: los ítems iguales (la
 * subsecuencia común más larga) quedan; entre dos que quedan, los que salen y entran en la misma
 * posición son un cambio del ítem, y el resto sale o entra. Puro.
 */
import { isDeepStrictEqual } from 'node:util'

export type ItemStep =
  | { kind: 'keep'; index: number }
  | { kind: 'change'; index: number; after: unknown }
  | { kind: 'remove'; index: number }
  /** Ítems nuevos, en orden, antes del siguiente paso. */
  | { kind: 'insert'; after: unknown[] }

/** La subsecuencia común más larga: los pares (índice en `before`, índice en `after`). */
function common(before: unknown[], after: unknown[]): [number, number][] {
  const lengths = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  )
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i][j] = isDeepStrictEqual(before[i], after[j])
        ? lengths[i + 1][j + 1] + 1
        : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const pairs: [number, number][] = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (isDeepStrictEqual(before[i], after[j])) {
      pairs.push([i, j])
      i++
      j++
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) i++
    else j++
  }
  return pairs
}

export function alignItems(before: unknown[], after: unknown[]): ItemStep[] {
  const steps: ItemStep[] = []
  let i = 0
  let j = 0
  const gap = (untilBefore: number, untilAfter: number) => {
    while (i < untilBefore && j < untilAfter)
      steps.push({ kind: 'change', index: i++, after: after[j++] })
    while (i < untilBefore) steps.push({ kind: 'remove', index: i++ })
    if (j < untilAfter) steps.push({ kind: 'insert', after: after.slice(j, untilAfter) })
    j = untilAfter
  }
  for (const [keptBefore, keptAfter] of common(before, after)) {
    gap(keptBefore, keptAfter)
    steps.push({ kind: 'keep', index: i++ })
    j++
  }
  gap(before.length, after.length)
  return steps
}
