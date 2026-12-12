import type { DomainEvent } from '../events/DomainEvent.js'
import { originOf } from '../events/DomainEvent.js'

/**
 * Los topes de una cadena de eventos: cuánto puede derivarse de un evento crudo (su `origin`).
 * Sin valor = sin tope. La org los fija para todas sus pipelines (`EngineOptions.originLimits`) y
 * una pipeline puede reemplazarlos con los suyos (`PipelineProps.limits`), más bajos o más altos.
 */
export interface OriginLimits {
  /** La profundidad más honda que corre: 0 = sólo el crudo; 1 = también lo que él deriva. */
  maxDepth?: number
  /** USD estimados que puede gastar la cadena de un origin: alcanzado, no corre nada más. */
  maxCostPerOrigin?: number
}

/** Lo que necesita `limitMismatch`: los topes de la org y lo que lleva gastado cada origin. */
export interface LimitContext {
  org?: OriginLimits
  /** Lo gastado (USD) por la cadena de un origin. Sin esto, el tope de costo no se aplica. */
  originCost?: (originId: string) => number
}

/**
 * Por qué `event` no corre una pipeline con los topes `own`, o `undefined` si corre. El tipo
 * repetido en la cadena se corta siempre: es un ciclo, y no depende de ningún ajuste.
 */
export function limitMismatch(
  event: DomainEvent<any>,
  own: OriginLimits | undefined,
  context: LimitContext,
): string | undefined {
  if (event.lineage?.includes(event.type)) {
    return `tipo repetido en la cadena: ${[...event.lineage, event.type].join(' → ')}`
  }
  const depth = pick(own, context.org, 'maxDepth')
  if (depth && event.depth > depth.value) {
    return `tope de profundidad (${depth.value}, ${depth.from}): el evento está en ${event.depth}`
  }
  const cost = pick(own, context.org, 'maxCostPerOrigin')
  if (cost && context.originCost) {
    const spent = context.originCost(originOf(event))
    if (spent >= cost.value) {
      return `tope de costo del origin (US$ ${usd(cost.value)}, ${cost.from}): lleva US$ ${usd(spent)}`
    }
  }
  return undefined
}

/** El tope que manda: el de la pipeline si lo tiene, si no el de la org. */
function pick(
  own: OriginLimits | undefined,
  org: OriginLimits | undefined,
  key: keyof OriginLimits,
): { value: number; from: 'de la pipeline' | 'de la org' } | undefined {
  if (own?.[key] !== undefined) return { value: own[key], from: 'de la pipeline' }
  if (org?.[key] !== undefined) return { value: org[key], from: 'de la org' }
  return undefined
}

function usd(value: number): string {
  return value.toFixed(2)
}

/** Una pipeline en el grafo de tipos: qué escucha y qué emite (los tipos fijos, sin plantillas). */
export interface TypeEdge {
  pipelineId: string
  on: readonly string[]
  emits: readonly string[]
}

/**
 * Las pipelines que cierran un ciclo de tipos (escuchan X y, directo o a través de otras, vuelven
 * a emitir X), con el ciclo dicho como cadena (`X → Y → X`). El corte por tipo repetido en
 * ejecución lo frena igual; esto lo dice antes, al guardar o al cargar.
 */
export function typeCycles(edges: readonly TypeEdge[]): Map<string, string> {
  const listeners = new Map<string, TypeEdge[]>()
  for (const edge of edges) {
    for (const type of edge.on) listeners.set(type, [...(listeners.get(type) ?? []), edge])
  }
  const cycles = new Map<string, string>()
  for (const edge of edges) {
    for (const start of edge.emits) {
      const path = reach(start, new Set(edge.on), listeners)
      if (path) {
        cycles.set(edge.pipelineId, path.join(' → '))
        break
      }
    }
  }
  return cycles
}

/** El camino de tipos de `start` a alguno de `targets` (con el de llegada al principio), o nada. */
function reach(
  start: string,
  targets: ReadonlySet<string>,
  listeners: ReadonlyMap<string, TypeEdge[]>,
): string[] | undefined {
  const seen = new Set<string>()
  const walk = (type: string, path: string[]): string[] | undefined => {
    if (targets.has(type)) return [type, ...path, type]
    if (seen.has(type)) return undefined
    seen.add(type)
    for (const next of listeners.get(type) ?? []) {
      for (const emitted of next.emits) {
        const found = walk(emitted, [...path, type])
        if (found) return found
      }
    }
    return undefined
  }
  return walk(start, [])
}
