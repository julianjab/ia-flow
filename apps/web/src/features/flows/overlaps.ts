/**
 * Cuándo un mismo evento dispara dos vías del mismo agente: dos tarjetas suyas (o dos vías de una)
 * con un disparador en común y lugares que se cruzan —la misma columna, o una de ellas en
 * cualquier columna—. Llegar a una columna no cuenta: es de esa columna. Puro; las condiciones no
 * se comparan, así que es un aviso, no un error.
 */
import type { AgentCard, CardPlace, CardTrigger, FlowInput } from '@ia-flow/shared'

export interface Overlap {
  agent: string
  trigger: CardTrigger
  /** Los lugares de las vías que se cruzan: una columna o `null` (cualquier columna). */
  places: Array<string | null>
}

const placeOf = (place: CardPlace) => ('column' in place ? place.column : null)
const cross = (a: string | null, b: string | null) => a === null || b === null || a === b

export function overlaps(board: FlowInput['board']): Overlap[] {
  const runs = board.cards.flatMap((card: AgentCard) =>
    card.runs.flatMap((run) =>
      run.triggers
        .filter((trigger) => trigger !== 'arrive')
        .map((trigger) => ({ agent: card.agent, trigger, place: placeOf(card.place) })),
    ),
  )
  const found = new Map<string, Overlap>()
  runs.forEach((a, i) => {
    for (const b of runs.slice(i + 1)) {
      if (a.agent !== b.agent || a.trigger !== b.trigger || !cross(a.place, b.place)) continue
      const key = `${a.agent}\u0000${a.trigger}`
      const overlap = found.get(key) ?? { agent: a.agent, trigger: a.trigger, places: [] }
      for (const place of [a.place, b.place]) {
        if (!overlap.places.includes(place)) overlap.places.push(place)
      }
      found.set(key, overlap)
    }
  })
  return [...found.values()]
}
