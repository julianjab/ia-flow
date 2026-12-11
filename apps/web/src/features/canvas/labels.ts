/** Cómo se dicen las cosas del lienzo en la web. */
import type { EventTypeInfo, SchemaField } from '@ia-flow/shared'
import type { ConditionField } from '@/ui/conditionRows'

const ORIGIN: Record<EventTypeInfo['origins'][number], string> = {
  seen: 'llegó',
  declared: 'declarado',
  known: 'conocido',
}

/** `llegó · declarado · 12 muestras`, o `conocido · sin muestras`. */
export function originText(type: EventTypeInfo): string {
  const origins = type.origins.map((origin) => ORIGIN[origin])
  const samples =
    type.samples === 0
      ? 'sin muestras'
      : `${type.samples} ${type.samples === 1 ? 'muestra' : 'muestras'}`
  return [...origins, samples].join(' · ')
}

/** Los campos del esquema de un tipo, como los pide el editor de condiciones. */
export function conditionFields(fields: readonly SchemaField[]): ConditionField[] {
  return fields.map((field) => ({
    path: field.path,
    label: field.label ?? field.path,
    type: field.type,
    ...(field.values?.length ? { values: field.values } : {}),
    ...(field.optional ? { note: ' — puede no venir' } : {}),
  }))
}
