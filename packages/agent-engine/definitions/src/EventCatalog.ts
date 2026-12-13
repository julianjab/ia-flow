/**
 * Qué eventos existen y qué campos trae cada uno: lo que un `when` puede mirar. Con él, un `field`
 * que ningún evento de `on` trae (`item.lables`) rompe al cargar, en vez de evaluar siempre a
 * falso —o a verdadero, con `notContains`— en producción. Puro: la app lo llena con su catálogo
 * (el runner, con el de sus tasks y sus crudos) y la definición puede sumar los suyos (`events/`).
 */

export type EventFieldType = 'string' | 'number' | 'boolean' | 'list' | 'object'

export interface EventFieldSchema {
  /** Ruta punteada sobre el payload, como la escribe un `when` (`item.status`, `pr.head.sha`). */
  path: string
  type: EventFieldType
}

export interface EventSchema {
  /** El tipo del evento (`on` de una pipeline). */
  type: string
  fields: readonly EventFieldSchema[]
  /** El payload trae lo que sea (un webhook crudo): cualquier campo pasa. */
  open?: boolean
}

/** Rutas que no son del payload del evento: lo que un paso ve además de él. */
const NOT_PAYLOAD = ['steps.', 'input.']

/** El payload se ve a sí mismo bajo `event.payload` (los briefs lo leen así). */
const SELF = 'event.payload.'

export interface WhenFieldProblem {
  path: string
  /** Por qué no pasa, en palabras, con los campos parecidos si los hay. */
  reason: string
}

export class EventCatalog {
  private readonly schemas = new Map<string, EventSchema>()

  constructor(schemas: Iterable<EventSchema> = []) {
    for (const schema of schemas) this.schemas.set(schema.type, schema)
  }

  has(type: string): boolean {
    return this.schemas.has(type)
  }

  get(type: string): EventSchema | undefined {
    return this.schemas.get(type)
  }

  types(): string[] {
    return [...this.schemas.keys()]
  }

  /** Otro catálogo con estos esquemas encima (uno con el mismo tipo lo reemplaza). */
  with(schemas: Iterable<EventSchema>): EventCatalog {
    return new EventCatalog([...this.schemas.values(), ...schemas])
  }

  /**
   * Los campos de `paths` que ningún evento de `on` trae. Vacío si pasan todos — o si algún tipo de
   * `on` no está en el catálogo: sin su forma no hay cómo juzgar, y un evento que nadie declaró no
   * puede romper una carga. Un campo pasa si lo declara alguno de los tipos (una pipeline que
   * escucha varios filtra por el campo de uno), si cuelga de un `object` o `list` declarado
   * (`task.pr.number`, `builtDependents.0`), o si el tipo es `open`.
   */
  unknownFields(on: readonly string[], paths: readonly string[]): WhenFieldProblem[] {
    const schemas = on.map((type) => this.schemas.get(type))
    if (schemas.length === 0 || schemas.some((schema) => schema === undefined)) return []
    const known = schemas as EventSchema[]
    if (known.some((schema) => schema.open)) return []
    return paths.flatMap((path) => {
      if (NOT_PAYLOAD.some((prefix) => path.startsWith(prefix))) return []
      const own = path.startsWith(SELF) ? path.slice(SELF.length) : path
      if (known.some((schema) => declares(schema, own))) return []
      return [{ path, reason: this.explain(known, own) }]
    })
  }

  private explain(schemas: EventSchema[], path: string): string {
    const types = schemas.map((schema) => schema.type).join(', ')
    const similar = [...new Set(schemas.flatMap((schema) => schema.fields.map((f) => f.path)))]
      .filter((candidate) => isSimilar(candidate, path))
      .slice(0, 3)
    return `no es un campo de ${types}${similar.length > 0 ? ` — ¿${similar.join(', ')}?` : ''}`
  }
}

function declares(schema: EventSchema, path: string): boolean {
  return schema.fields.some(
    (field) =>
      field.path === path ||
      ((field.type === 'object' || field.type === 'list') && path.startsWith(`${field.path}.`)),
  )
}

/** Mismo prefijo hasta el último punto, o a una edición de distancia en el último segmento. */
function isSimilar(candidate: string, path: string): boolean {
  const head = (p: string) => p.slice(0, p.lastIndexOf('.') + 1)
  const tail = (p: string) => p.slice(p.lastIndexOf('.') + 1)
  if (head(candidate) !== head(path)) return false
  const a = tail(candidate).toLowerCase()
  const b = tail(path).toLowerCase()
  return a === b || closeEnough(a, b)
}

/** Distancia de edición ≤ 2 (typos: una letra cambiada, una de menos, dos trocadas). */
function closeEnough(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return false
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = rows[i] as number[]
      const prev = rows[i - 1] as number[]
      row[j] = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
  }
  return (rows[a.length]?.[b.length] ?? Number.POSITIVE_INFINITY) <= 2
}
