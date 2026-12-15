import { type ComputedRef, computed, type InjectionKey, inject, provide } from 'vue'
import { useLibraryStore } from '../libraryStore'
import type { Step } from '../model/steps'
import { useRuleStore } from '../ruleStore'

// Los pasos guardados con nombre (compuesto A) para el menú «+ Paso», que vive varias capas abajo
// (Haz, las salidas, las cadenas de Topes y de «Si algo sale mal»). Quien arma la pantalla los
// provee; el menú los muestra si están. Se insertan como COPIA: un cambio en el juego no llega a
// las reglas que ya lo copiaron.

export interface SavedSteps {
  list: ComputedRef<{ id: string; name?: string }[]>
  /** Los pasos del juego, ya copiados; `null` si no se pudieron leer. */
  copy: (id: string) => Promise<Step[] | null>
}

const KEY: InjectionKey<SavedSteps> = Symbol('saved-steps')

export const provideSavedSteps = (saved: SavedSteps) => provide(KEY, saved)

/** Los pasos guardados de la pantalla; `null` si nadie los provee. */
export const useSavedSteps = (): SavedSteps | null => inject(KEY, null)

/** Provee los pasos guardados del ámbito abierto: la lista sale del índice, los pasos se leen al
 *  elegirlos (una vez) y se copian enteros. */
export function provideScopeSavedSteps(): void {
  const rules = useRuleStore()
  const library = useLibraryStore()
  provideSavedSteps({
    list: computed(() =>
      (rules.summary?.blocks ?? [])
        .filter((b) => b.kind === 'steps')
        .map((b) => ({ id: b.id, ...(b.name ? { name: b.name } : {}) })),
    ),
    copy: async (id) => {
      if (!(await library.read('steps', [id]))) return null
      const steps = library.docOf('steps', id)?.steps
      return Array.isArray(steps) ? (structuredClone(steps) as Step[]) : null
    },
  })
}
