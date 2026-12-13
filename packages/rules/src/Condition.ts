export type ConditionOp =
  | 'eq'
  | 'neq'
  | 'exists'
  | 'notExists'
  | 'in'
  | 'notIn'
  | 'contains'
  | 'notContains'
  | 'matches'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'

export interface ConditionLeaf {
  /** Path punteado sobre el payload, ej. "task.status" o "trip.origin". */
  field: string
  op: ConditionOp
  value?: unknown
  /** Compara contra OTRO campo del mismo payload en vez de un `value` fijo (ej. `changes.to`
   *  `neq` `changes.from`). No aplica a `matches`, cuyo patrón se compila al armar. */
  valueFrom?: string
  /** Cómo se combina con la condición anterior de la misma lista — default 'and'. */
  logic?: 'and' | 'or'
}

/**
 * Un grupo, los paréntesis de una lista que si no se pliega de izquierda a derecha. `all` es una
 * lista entre paréntesis: sus filas se pliegan igual (default `and`, cada una con su `logic`).
 * `any` se cumple con alguna de sus filas, que no llevan `logic`. Afuera, el grupo se encadena
 * como cualquier fila, con su propio `logic`.
 */
export type ConditionGroup =
  | { any: ConditionRow[]; all?: never; logic?: 'and' | 'or' }
  | { all: ConditionRow[]; any?: never; logic?: 'and' | 'or' }

/** Lo contrario de una fila (`{ not: { ref: epic } }`). Afuera se encadena con su `logic`. */
export interface ConditionNot {
  not: ConditionRow
  logic?: 'and' | 'or'
}

/** Una condición con nombre del catálogo (`{ ref: owned_task }`). Se resuelve al cargar
 *  (`resolveRefs`): una `Condition` nunca ve un `ref`. */
export interface ConditionRef {
  ref: string
  logic?: 'and' | 'or'
}

export type ConditionRow = ConditionLeaf | ConditionGroup | ConditionNot | ConditionRef

export const isGroup = (row: ConditionRow): row is ConditionGroup => 'any' in row || 'all' in row
export const isNot = (row: ConditionRow): row is ConditionNot => 'not' in row
export const isRef = (row: ConditionRow): row is ConditionRef => 'ref' in row

/** Un `when` puro sobre un payload — sin I/O, testeable sin levantar nada. */
export class Condition {
  /** Vacío en un grupo: lo que mira está en sus `group.conditions` (ver `leaves`). */
  readonly field: string
  readonly op: ConditionOp
  readonly value?: unknown
  readonly valueFrom?: string
  readonly logic: 'and' | 'or'
  /** La regex de un `matches`, compilada una vez al construir: un patrón inválido rompe ACÁ (al
   *  armar la pipeline, como un ruteo mal cableado) y no en cada `evaluate`, donde tiraría dentro
   *  del dispatch y tumbaría a las demás pipelines del evento. El texto que se testea suele venir
   *  de terceros (el body de un comentario): el patrón tiene que ser lineal, sin backtracking
   *  catastrófico. */
  private readonly pattern?: RegExp
  readonly group?: { mode: 'any' | 'all'; conditions: Condition[] }
  /** La fila que niega un `not`. */
  readonly negated?: Condition

  constructor(row: ConditionRow, parent?: 'any' | 'all' | 'not') {
    checkLogic(row, parent)
    this.logic = row.logic ?? 'and'
    if (isRef(row)) {
      throw new Error(`condition: ref "${row.ref}" sin resolver (resolveRefs con el catálogo)`)
    }
    if (isNot(row)) {
      this.negated = new Condition(row.not, 'not')
      this.field = ''
      this.op = 'exists'
      return
    }
    if (isGroup(row)) {
      if (row.any !== undefined && row.all !== undefined) {
        throw new Error('condition: un grupo es any o all, no los dos')
      }
      const mode = row.any !== undefined ? 'any' : 'all'
      const rows = (mode === 'any' ? row.any : row.all) ?? []
      if (rows.length === 0) throw new Error(`condition: el grupo ${mode} está vacío`)
      this.group = { mode, conditions: rows.map((child) => new Condition(child, mode)) }
      this.field = ''
      this.op = 'exists'
      return
    }
    this.field = row.field
    this.op = row.op
    this.value = row.value
    if (row.valueFrom !== undefined) {
      if (row.op === 'matches') {
        throw new Error(`condition ${row.field} matches: no admite valueFrom (el patrón es fijo)`)
      }
      this.valueFrom = row.valueFrom
    }
    this.pattern = compilePattern(row)
  }

  /** La condición y lo que vino en el payload — para explicar por qué algo no matcheó. */
  describe(payload: unknown): string {
    if (this.negated) return `not(${this.negated.describe(payload)})`
    if (this.group) {
      const inner = this.group.conditions.map((condition) => condition.describe(payload))
      return `${this.group.mode}(${inner.join('; ')})`
    }
    const expected =
      this.valueFrom !== undefined
        ? ` ${this.valueFrom} (${JSON.stringify(getPath(payload, this.valueFrom))})`
        : this.value === undefined
          ? ''
          : ` ${JSON.stringify(this.value)}`
    const actual = getPath(payload, this.field)
    return `${this.field} ${this.op}${expected} (vino ${actual === undefined ? 'nada' : JSON.stringify(actual)})`
  }

  evaluate(payload: unknown): boolean {
    if (this.negated) return !this.negated.evaluate(payload)
    if (this.group) {
      const { mode, conditions } = this.group
      return mode === 'any'
        ? conditions.some((condition) => condition.evaluate(payload))
        : Condition.evaluateAll(conditions, payload)
    }
    return this.evaluateLeaf(payload)
  }

  private evaluateLeaf(payload: unknown): boolean {
    const actual = getPath(payload, this.field)
    const value = this.valueFrom !== undefined ? getPath(payload, this.valueFrom) : this.value
    switch (this.op) {
      case 'eq':
        return actual === value
      case 'neq':
        return actual !== value
      case 'exists':
        return actual !== undefined && actual !== null
      case 'notExists':
        return actual === undefined || actual === null
      case 'in':
        return Array.isArray(value) && value.includes(actual)
      case 'notIn':
        return Array.isArray(value) && !value.includes(actual)
      case 'contains':
        if (Array.isArray(actual)) return actual.includes(value)
        if (typeof actual === 'string' && typeof value === 'string') {
          return actual.includes(value)
        }
        return false
      case 'notContains':
        if (Array.isArray(actual)) return !actual.includes(value)
        if (typeof actual === 'string' && typeof value === 'string') {
          return !actual.includes(value)
        }
        // Sin lista (campo ausente): no puede contener nada — mismo criterio que `neq`.
        return true
      case 'matches':
        // `value` es el source de una regex (ej. `^(?![\s\S]*<!-- ia-flow:)`, el filtro de
        // claw-agents para ignorar comentarios del propio pipeline). Sólo matchea strings.
        return typeof actual === 'string' && this.pattern !== undefined && this.pattern.test(actual)
      case 'gt':
        return typeof actual === 'number' && typeof value === 'number' && actual > value
      case 'gte':
        return typeof actual === 'number' && typeof value === 'number' && actual >= value
      case 'lt':
        return typeof actual === 'number' && typeof value === 'number' && actual < value
      case 'lte':
        return typeof actual === 'number' && typeof value === 'number' && actual <= value
      default:
        return false
    }
  }

  /** La fila de la que sale — el inverso de `new Condition(row)`, para guardarla (ej. la pausa
   *  de una ejecución persistida). */
  toRow(): ConditionRow {
    return { ...this.bareRow(), logic: this.logic }
  }

  private bareRow(): ConditionRow {
    if (this.negated) return { not: this.negated.bareRow() }
    if (this.group) {
      const { mode, conditions } = this.group
      if (mode === 'any') return { any: conditions.map((condition) => condition.bareRow()) }
      return {
        all: conditions.map((condition) =>
          condition.logic === 'or' ? condition.toRow() : condition.bareRow(),
        ),
      }
    }
    return {
      field: this.field,
      op: this.op,
      ...(this.value !== undefined ? { value: this.value } : {}),
      ...(this.valueFrom !== undefined ? { valueFrom: this.valueFrom } : {}),
    }
  }

  /** Las condiciones simples que la componen: ella misma, o las de su grupo o su `not`. */
  leaves(): Condition[] {
    if (this.negated) return this.negated.leaves()
    return this.group ? this.group.conditions.flatMap((condition) => condition.leaves()) : [this]
  }

  /** Varias listas que se tienen que cumplir todas (el `when` de un agente y el de su paso). Con
   *  una sola con filas, ésa tal cual; con varias, cada una entre paréntesis (un grupo `all`):
   *  concatenarlas plegaría el `o` de una con las filas de la otra. */
  static and(...lists: Condition[][]): Condition[] {
    const present = lists.filter((list) => list.length > 0)
    if (present.length <= 1) return present[0] ?? []
    return present.map((list) => new Condition({ all: list.map((condition) => condition.toRow()) }))
  }

  /** Las filas simples de una lista, abriendo grupos y `not` — para validar qué campos mira. Un
   *  `ref` sin resolver tira: sus campos están en el catálogo (`resolveRefs` antes). */
  static leafRows(rows: ConditionRow[] | undefined): ConditionLeaf[] {
    return (rows ?? []).flatMap((row) => {
      if (isRef(row)) throw new Error(`condition: ref "${row.ref}" sin resolver`)
      if (isNot(row)) return Condition.leafRows([row.not])
      return isGroup(row) ? Condition.leafRows(row.any ?? row.all) : [row]
    })
  }

  static fromRows(rows: ConditionRow[] | undefined): Condition[] {
    return (rows ?? []).map((row) => new Condition(row))
  }

  /**
   * Evalúa una lista de conditions con `and`/`or` en cadena (izquierda a derecha, sin
   * precedencia de operadores — el `logic` de cada entrada dice cómo se combina con el
   * resultado acumulado hasta ahí). Lista vacía = matchea siempre.
   */
  static evaluateAll(conditions: Condition[], payload: unknown): boolean {
    if (conditions.length === 0) return true
    let result = conditions[0].evaluate(payload)
    for (let i = 1; i < conditions.length; i++) {
      const condition = conditions[i]
      const value = condition.evaluate(payload)
      result = condition.logic === 'or' ? result || value : result && value
    }
    return result
  }
}

/** Un `logic` donde no significa nada: en las filas de un `any` (alcanza con una) o en la de un
 *  `not` (es una sola). */
function checkLogic(row: ConditionRow, parent?: 'any' | 'all' | 'not'): void {
  if (row.logic === undefined) return
  if (parent === 'any') {
    throw new Error('condition: las filas de un grupo any no llevan logic (alcanza con una)')
  }
  if (parent === 'not') {
    throw new Error('condition: la fila de un not no lleva logic (es una sola)')
  }
}

function compilePattern(row: ConditionLeaf): RegExp | undefined {
  if (row.op !== 'matches' || typeof row.value !== 'string') return undefined
  try {
    return new RegExp(row.value)
  } catch (error) {
    throw new Error(
      `condition ${row.field} matches: regex inválida ${JSON.stringify(row.value)} (${(error as Error).message})`,
    )
  }
}

function getPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc == null || typeof acc !== 'object') return undefined
    return (acc as Record<string, unknown>)[key]
  }, source)
}
