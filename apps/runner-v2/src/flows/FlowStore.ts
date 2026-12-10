import type { Flow, FlowInput } from '@ia-flow/shared'

/** Dónde se guardan los flujos que se editan desde la web. */
export interface FlowStore {
  list(): Flow[]
  get(id: string): Flow | undefined
  create(input: FlowInput): Flow
  /** El flujo guardado, o `undefined` si no existe. */
  update(id: string, input: FlowInput): Flow | undefined
  /** `false` si no existía. */
  remove(id: string): boolean
}
