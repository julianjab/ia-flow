import { type ComputedRef, type InjectionKey, inject, provide } from 'vue'
import type { Step } from '../model/steps'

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
