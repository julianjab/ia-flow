/**
 * Las señales que prende el intake de un runner: las opciones de `resolve_task` en sus pipelines
 * (`with: { notifyParent: true }`) y el `stacking` de un proyecto. Sin la señal, el evento o el
 * campo que depende de ella no existe, y la web lo muestra en gris. Puro.
 */
import { type EventSignal, EventSignalSchema } from '@ia-flow/shared'

const INTAKE_ACTION = 'resolve_task'

/** Cada `with` de un paso `resolve_task`, en cualquier nivel de la pipeline. */
function intakeOptions(node: unknown, found: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) intakeOptions(item, found)
    return
  }
  if (typeof node !== 'object' || node === null) return
  const record = node as Record<string, unknown>
  if (record.action === INTAKE_ACTION && typeof record.with === 'object' && record.with !== null) {
    found.push(record.with as Record<string, unknown>)
  }
  for (const value of Object.values(record)) intakeOptions(value, found)
}

const isOn = (value: unknown) =>
  value === true || (typeof value === 'string' && value.length > 0) || Array.isArray(value)

export function intakeSignals(pipelines: readonly unknown[], stacking: boolean): EventSignal[] {
  const options: Record<string, unknown>[] = []
  intakeOptions(pipelines, options)
  const on = new Set<EventSignal>(stacking ? ['stacking'] : [])
  for (const withs of options) {
    for (const [key, value] of Object.entries(withs)) {
      const signal = EventSignalSchema.safeParse(key)
      if (signal.success && isOn(value)) on.add(signal.data)
    }
  }
  return EventSignalSchema.options.filter((signal) => on.has(signal))
}
