/** Cómo se dicen las cosas del lienzo en la web. */
import type { ConditionOp } from '@ia-flow/rules'
import type {
  CanvasLimits,
  CanvasMaxRuns,
  CardCondition,
  CatalogAction,
  ConditionParam,
  EventSampleInfo,
  EventSchema,
  EventTypeInfo,
  SchemaField,
} from '@ia-flow/shared'
import type { ComboOption } from '@/ui/combobox'
import { type ConditionField, OP_LABELS } from '@/ui/conditionRows'
import type { TemplateField } from '@/ui/schemaForm'

const ORIGIN: Record<EventTypeInfo['origins'][number], string> = {
  seen: 'llegó',
  declared: 'de una task',
  known: 'declarado',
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

/** Lo que se agrega al nombre: si a veces no viene, o si vino con tipos distintos. */
function fieldNote(field: SchemaField): string | undefined {
  const notes = [
    ...(field.optional ? ['a veces no viene'] : []),
    ...(field.type === 'mixed' ? ['tipo mixto'] : []),
  ]
  return notes.length ? ` — ${notes.join(', ')}` : undefined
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
      ...(fieldNote(field) ? { note: fieldNote(field) } : {}),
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

const PARAM_TYPES: Record<ConditionParam['type'], string> = {
  text: 'texto',
  number: 'número',
  list: 'lista',
}

/** Los parámetros declarados, como los lee una plantilla: `{{params.nombre}}`, con su etiqueta. */
export function paramFields(params: readonly ConditionParam[]): TemplateField[] {
  return params
    .filter((param) => param.name.trim())
    .map((param) => ({
      path: `params.${param.name.trim()}`,
      type: PARAM_TYPES[param.type],
      hint: [param.label.trim(), 'parámetro'].filter(Boolean).join(' · '),
    }))
}

/** Un evento de task (`TASK_EVENTS`: `issue_comment`, `item.status_changed`…) sale de
 *  `resolve_task`, no de un webhook: sobre un crudo no llega. */
const isTask = (type: EventTypeInfo) => type.origins.includes('declared')

const EVENT_GROUPS = [
  'Llegaron a este runner',
  'GitHub y Slack',
  'De una task: requieren resolve_task y un board',
] as const

/** Los tipos de evento para el combobox: primero los crudos que llegaron, después los crudos
 *  declarados (`github.*`, `slack.*`) y al final los de una task; abajo, su nombre, de dónde sale
 *  y sus muestras. */
export function eventOptions(types: readonly EventTypeInfo[]): ComboOption[] {
  const group = (type: EventTypeInfo) => (isTask(type) ? 2 : type.origins.includes('seen') ? 0 : 1)
  return [...types]
    .map((type, index) => ({ type, index, group: group(type) }))
    .sort((a, b) => a.group - b.group || a.index - b.index)
    .map(({ type, group: at }) => ({
      value: type.type,
      title: type.type,
      group: EVENT_GROUPS[at],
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

/** Un `when` en una línea, como se lee: `actor no es {{runner.bot}} y …`. */
export function whenText(rows: readonly CardCondition[]): string {
  return rows
    .map((row) => {
      if ('all' in row && row.all) return `(${whenText(row.all)})`
      if ('any' in row && row.any) return `(${row.any.map((r) => whenText([r])).join(' o ')})`
      const leaf = row as { field: string; op: ConditionOp; value?: unknown }
      const value =
        leaf.value === undefined
          ? ''
          : ` ${Array.isArray(leaf.value) ? leaf.value.join(', ') : String(leaf.value)}`
      return `${leaf.field} ${OP_LABELS[leaf.op] ?? leaf.op}${value}`
    })
    .join(' y ')
}

/** El estado del evento elegido en UNA línea (qué es ya lo dice el combobox): si se conocen sus
 *  campos y si hay muestras contra las que probar. Reemplaza las ayudas sueltas de cada control. */
export function eventStatus(
  type: EventTypeInfo | undefined,
  schema: EventSchema | null,
  samples: number,
  loading: boolean,
): string {
  if (!type && !schema)
    return loading ? 'Leyendo el evento…' : 'De él salen los campos y la prueba en seco.'
  if (loading || !schema) return 'Leyendo sus campos…'
  if (schema.source === 'none') return 'Todavía no llegó: sin campos, la ruta se escribe'
  const fields =
    schema.source === 'declared'
      ? 'Campos declarados'
      : `Campos de ${schema.samples} ${schema.samples === 1 ? 'muestra' : 'muestras'}`
  return [
    fields,
    ...(schema.version ? [versionText(schema.version)] : []),
    samples ? `prueba en seco con ${samples}` : 'sin muestras para probar',
  ].join(' · ')
}

const SHOWN_CHANGES = 3

/** `v2 · +pais −region`: la versión del esquema inferido y qué cambió respecto de la anterior
 *  (las primeras tres rutas; el resto, contado). */
export function versionText(version: NonNullable<EventSchema['version']>): string {
  if (version.version === 1) return 'v1'
  const changes = [
    ...version.added.map((path) => `+${path}`),
    ...version.removed.map((path) => `−${path}`),
  ]
  const shown = changes.slice(0, SHOWN_CHANGES).join(' ')
  const rest = changes.length - SHOWN_CHANGES
  return [`v${version.version}`, rest > 0 ? `${shown} y ${rest} más` : shown]
    .filter(Boolean)
    .join(' · ')
}

/** Unos topes en una línea («profundidad 2 · US$ 5 por origin»); sin ninguno, «sin tope». */
export function limitsText(limits: CanvasLimits | undefined): string {
  const parts = [
    ...(limits?.max_depth !== undefined ? [`profundidad ${limits.max_depth}`] : []),
    ...(limits?.max_cost_per_origin !== undefined
      ? [`US$ ${limits.max_cost_per_origin} por origin`]
      : []),
  ]
  return parts.length ? parts.join(' · ') : 'sin tope'
}

/** Los topes de una pipeline dichos contra los de la org: los propios, y lo que hereda. */
export function pipelineLimitsText(
  own: CanvasLimits | undefined,
  org: CanvasLimits | undefined,
): string {
  const merged: CanvasLimits = {
    ...(org?.max_depth !== undefined ? { max_depth: org.max_depth } : {}),
    ...(org?.max_cost_per_origin !== undefined
      ? { max_cost_per_origin: org.max_cost_per_origin }
      : {}),
    ...(own?.max_depth !== undefined ? { max_depth: own.max_depth } : {}),
    ...(own?.max_cost_per_origin !== undefined
      ? { max_cost_per_origin: own.max_cost_per_origin }
      : {}),
  }
  const mine = own?.max_depth !== undefined || own?.max_cost_per_origin !== undefined
  return `${mine ? 'propios' : 'los de la org'}: ${limitsText(merged)}`
}

/** Qué hizo una pipeline con un evento de la cadena, en una línea («Responder: corrió»). */
export function decisionText(
  decision: {
    pipeline_id: string
    verdict: string
    reason?: string
    notes?: { kind: string; text: string }[]
  },
  names: ReadonlyMap<string, string>,
): string {
  const name = names.get(decision.pipeline_id) ?? decision.pipeline_id
  if (decision.verdict === 'ran') {
    const notes = (decision.notes ?? []).map((note) =>
      note.kind === 'log' ? `log: ${note.text}` : note.text,
    )
    return notes.length ? `${name}: ${notes.join(' · ')}` : `${name}: corrió`
  }
  if (decision.verdict === 'lost_to_exclusive') return `${name}: ganó otra`
  if (decision.verdict === 'exhausted') {
    return `${name}: tope${decision.reason ? ` · ${decision.reason}` : ''}`
  }
  return `${name}: no corrió${decision.reason ? ` · ${decision.reason}` : ''}`
}

const SINGLE_FIELD = /^\{\{([\w.-]+)\}\}$/

/** Lo que el combobox de la clave muestra elegido: el campo de `{{campo}}`, o la plantilla tal
 *  cual si es otra cosa (`lead-{{id}}`). */
export function keyField(key: string | undefined): string {
  if (!key) return ''
  return SINGLE_FIELD.exec(key)?.[1] ?? key
}

/** La clave a partir de lo elegido: un campo se vuelve `{{campo}}`; lo que ya trae `{{` va tal
 *  cual; vacío, sin clave. */
export function keyFromField(value: string): string | undefined {
  const text = value.trim()
  if (!text) return undefined
  return text.includes('{{') ? text : `{{${text}}}`
}

/** La fila plegada de la clave: «issue.number · 1 vez», o «ninguna». */
export function keyText(key: string | undefined, maxRuns: CanvasMaxRuns | undefined): string {
  if (!key) return 'ninguna'
  const max = maxRuns?.max
  const times = max === undefined ? 'sin tope' : max === 1 ? '1 vez' : `${max} veces`
  return `${keyField(key)} · ${times}`
}
