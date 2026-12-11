/** Cómo se dicen las cosas del lienzo en la web. */
import type { CatalogAction, EventSampleInfo, EventTypeInfo, SchemaField } from '@ia-flow/shared'
import type { ComboOption } from '@/ui/combobox'
import type { ConditionField } from '@/ui/conditionRows'
import type { TemplateField } from '@/ui/schemaForm'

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

/** Lo que vino en `path` en la primera muestra que lo trae, en una línea corta. */
export function exampleAt(samples: readonly EventSampleInfo[], path: string): string | undefined {
  for (const sample of samples) {
    let value: unknown = sample.payload
    for (const key of path.split('.')) {
      value =
        typeof value === 'object' && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined
    }
    if (value === undefined || value === null || typeof value === 'object') continue
    const text = String(value).replace(/\s+/g, ' ').trim()
    return text.length > 40 ? `${text.slice(0, 39)}…` : text
  }
  return undefined
}

/** Lo que vale un campo, para la línea de abajo: sus valores, o un ejemplo de las muestras. */
function valueHint(field: SchemaField, samples: readonly EventSampleInfo[]): string | undefined {
  if (field.values?.length) return field.values.map((value) => value || '—').join(', ')
  const example = exampleAt(samples, field.path)
  return example === undefined ? undefined : `ej. ${example}`
}

/** Los campos del esquema de un tipo, como los pide el editor de condiciones. */
export function conditionFields(
  fields: readonly SchemaField[],
  samples: readonly EventSampleInfo[] = [],
): ConditionField[] {
  return fields.map((field) => {
    const hint = valueHint(field, samples)
    return {
      path: field.path,
      label: field.label ?? field.path,
      type: field.type,
      ...(field.values?.length ? { values: field.values } : {}),
      ...(field.optional ? { note: ' — puede no venir' } : {}),
      ...(hint ? { hint } : {}),
    }
  })
}

/** Los campos que una plantilla `{{campo}}` de un paso puede leer. */
export function templateFields(
  fields: readonly SchemaField[],
  samples: readonly EventSampleInfo[] = [],
): TemplateField[] {
  return fields
    .filter((field) => field.type !== 'object' && field.type !== 'list')
    .map((field) => {
      const hint = [field.label, valueHint(field, samples)].filter(Boolean).join(' · ')
      return { path: field.path, type: field.type, ...(hint ? { hint } : {}) }
    })
}

const ORIGIN_GROUP: Record<EventTypeInfo['origins'][number], string> = {
  seen: 'Llegaron a este runner',
  declared: 'De una task (declarados)',
  known: 'Conocidos, todavía no llegaron',
}

/** Los tipos de evento para el combobox: agrupados por de dónde salen (lo que llegó primero) y
 *  con su nombre y sus muestras abajo. */
export function eventOptions(types: readonly EventTypeInfo[]): ComboOption[] {
  const rank = (type: EventTypeInfo) =>
    type.origins.includes('seen') ? 0 : type.origins.includes('declared') ? 1 : 2
  return [...types]
    .sort((a, b) => rank(a) - rank(b))
    .map((type) => ({
      value: type.type,
      title: type.type,
      group:
        ORIGIN_GROUP[
          type.origins.includes('seen')
            ? 'seen'
            : type.origins.includes('declared')
              ? 'declared'
              : 'known'
        ],
      ...(type.label ? { keep: type.label } : {}),
      rest: originText(type),
    }))
}

/** Las que más sirven con un evento crudo, en este orden, arriba de todo. */
export const FEATURED_ACTIONS = ['comment', 'update_issue', 'post_notice', 'slack_post_message']

const ACTION_GROUP = { raw: 'Sobre el evento', task: 'Después de resolve_task' } as const

/** Las acciones que sirven en un paso: sin las del agente (su worktree, el asistente), las de
 *  crudo arriba (las destacadas primero) y las que piden una task después. Abajo, si escribe o
 *  lee, qué requiere y qué hace. */
export function actionOptions(actions: readonly CatalogAction[]): ComboOption[] {
  const featured = (id: string) => {
    const at = FEATURED_ACTIONS.indexOf(id)
    return at < 0 ? FEATURED_ACTIONS.length : at
  }
  return actions
    .filter((action) => action.use !== 'agent')
    .sort(
      (a, b) =>
        Number(a.use === 'task') - Number(b.use === 'task') ||
        featured(a.id) - featured(b.id) ||
        a.id.localeCompare(b.id),
    )
    .map((action) => ({
      value: action.id,
      title: action.id,
      group: ACTION_GROUP[action.use === 'task' ? 'task' : 'raw'],
      chip: action.writes ? 'escribe' : 'lee',
      ...(action.needs.length ? { keep: `requiere ${action.needs.join(' y ')}` } : {}),
      rest: action.description,
      terms: action.description,
    }))
}
