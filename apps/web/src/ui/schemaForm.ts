/**
 * Lo que `SchemaForm.vue` lee de un JSON Schema de objeto: una entrada por propiedad, con la forma
 * de control que le toca. Sin dominio: no sabe de acciones ni de eventos.
 */

export type SchemaPropKind =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum'
  | 'strings'
  | 'unsupported'

export interface SchemaProp {
  key: string
  kind: SchemaPropKind
  label: string
  /** El `type` tal cual, para decir qué no se sabe editar. */
  type: string
  required: boolean
  description?: string
  options?: string[]
  /** El default, si lo hay, como lo dice el placeholder (R21). */
  placeholder?: string
}

/** Un campo que una plantilla `{{campo}}` puede leer: su ruta y, abajo en la sugerencia, su tipo
 *  y lo que vale (valores vistos o un ejemplo). */
export interface TemplateField {
  path: string
  type?: string
  hint?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** El `type` de una propiedad; `["string", "null"]` cuenta como `string`. */
function typeOf(schema: Record<string, unknown>): string {
  const type = schema.type
  if (Array.isArray(type)) return String(type.find((t) => t !== 'null') ?? 'unknown')
  return typeof type === 'string' ? type : 'unknown'
}

function kindOf(schema: Record<string, unknown>): SchemaPropKind {
  if (Array.isArray(schema.enum) && schema.enum.every((v) => typeof v === 'string')) return 'enum'
  const type = typeOf(schema)
  if (type === 'array') {
    const items = isRecord(schema.items) ? schema.items : {}
    return typeOf(items) === 'string' ? 'strings' : 'unsupported'
  }
  if (type === 'string' || type === 'number' || type === 'integer' || type === 'boolean')
    return type
  return 'unsupported'
}

export function schemaProps(schema: Record<string, unknown>): SchemaProp[] {
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required) ? schema.required.map(String) : []
  return Object.entries(properties).map(([key, raw]) => {
    const prop = isRecord(raw) ? raw : {}
    const kind = kindOf(prop)
    return {
      key,
      kind,
      label: typeof prop.title === 'string' ? prop.title : key,
      type: typeOf(prop),
      required: required.includes(key),
      ...(typeof prop.description === 'string' ? { description: prop.description } : {}),
      ...(kind === 'enum' ? { options: (prop.enum as string[]).slice() } : {}),
      ...(prop.default !== undefined && !isRecord(prop.default)
        ? { placeholder: String(prop.default) }
        : {}),
    }
  })
}
