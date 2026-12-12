/**
 * Dónde viven las fuentes de webhook genérico y sus secretos (el puerto; en el runner,
 * `storage/SqliteHookSources.ts`). El secreto en claro sólo sale al crear o regenerar, y para
 * verificar una firma (`secretOf`).
 */
import type { HookSourceInput } from '@ia-flow/shared'

export interface StoredHookSource extends HookSourceInput {
  name: string
  created_at: string
  rotated_at: string
}

export interface HookSources {
  list(): StoredHookSource[]
  get(name: string): StoredHookSource | undefined
  /** El secreto para verificar una entrega, o `undefined` si la fuente no existe. */
  secretOf(name: string): string | undefined
  /** Crea la fuente con un secreto nuevo; tira si ya existe. */
  create(input: HookSourceInput & { name: string }): { source: StoredHookSource; secret: string }
  /** Un secreto nuevo: el anterior deja de valer en el acto. */
  rotate(name: string): { source: StoredHookSource; secret: string } | undefined
  remove(name: string): boolean
}
