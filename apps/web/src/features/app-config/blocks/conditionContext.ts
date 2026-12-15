import type { EventFieldInfo } from '@ia-flow/shared'
import { type ComputedRef, computed, type InjectionKey, inject, provide } from 'vue'

// Lo que una condición necesita para dibujarse donde sea (el `when` de un camino de «Elige uno»,
// varias capas abajo de la regla): los datos de los avisos de la regla y las condiciones guardadas
// de la fuente. Lo provee el editor de la regla; sin él, listas vacías.

export interface ConditionContext {
  fields: ComputedRef<EventFieldInfo[]>
  saved: ComputedRef<string[]>
}

const KEY: InjectionKey<ConditionContext> = Symbol('condition-context')

export const provideConditionContext = (context: ConditionContext) => provide(KEY, context)

export function useConditionContext(): ConditionContext {
  return inject(KEY, null) ?? { fields: computed(() => []), saved: computed(() => []) }
}
