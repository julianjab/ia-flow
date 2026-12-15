// 3 · Paso, puro: las salidas de un agente vistas desde un paso. El agente las declara (`exits`
// del agente: `description`, `input`, `optional`, `default`); el paso elige cuáles ofrece
// (`exits` del paso). Sin `exits` en el paso, se ofrecen todas las que no son opcionales; con él,
// sólo las que nombra. `failed` e `interrupted` son del motor y no se listan acá.

type Doc = Record<string, unknown>

export interface ExitView {
  name: string
  description?: string
  /** Los nombres de lo que trae (`input`), si los declara inline. */
  brings: string[]
  optional: boolean
  /** Se ofrece en este paso. */
  offered: boolean
  hasDefault: boolean
}

const record = (value: unknown): Doc =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Doc) : {}

/** Las salidas del agente (sin `exits`, la de siempre: `done`), vistas desde el paso. */
export function exitsOf(agent: Doc, step: Doc): ExitView[] {
  const declared = record(agent.exits)
  const names = Object.keys(declared).length > 0 ? Object.keys(declared) : ['done']
  const chosen = step.exits === undefined ? null : record(step.exits)
  return names.map((name) => {
    const node = record(declared[name])
    const optional = node.optional === true
    const input = node.input
    return {
      name,
      ...(typeof node.description === 'string' ? { description: node.description } : {}),
      brings: typeof input === 'string' ? [input] : Object.keys(record(input)),
      optional,
      offered: chosen ? name in chosen : !optional,
      hasDefault: node.default !== undefined,
    }
  })
}

/**
 * El `exits` del paso con la salida `name` prendida o apagada. Si el resultado ofrece justo lo
 * de siempre (todas las no opcionales, sin textos propios), el paso vuelve a no declarar `exits`.
 */
export function toggleExit(agent: Doc, step: Doc, name: string, on: boolean): Doc | undefined {
  const views = exitsOf(agent, step)
  const current = record(step.exits)
  const next: Doc = {}
  for (const view of views) {
    const offered = view.name === name ? on : view.offered
    if (offered) next[view.name] = current[view.name] ?? {}
  }
  const plain = Object.values(next).every((node) => Object.keys(record(node)).length === 0)
  const defaults = views.filter((v) => !v.optional).map((v) => v.name)
  const sameAsDefault =
    plain && Object.keys(next).length === defaults.length && defaults.every((d) => d in next)
  return sameAsDefault ? undefined : next
}

export interface NewExit {
  name: string
  description: string
  brings: string[]
  optional: boolean
}

/** Un nombre de salida válido: minúsculas, dígitos y `_`, y que no sea del motor. */
export function exitNameProblem(name: string, agent: Doc): string | null {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) return 'Minúsculas, dígitos y _; empieza con una letra.'
  if (name === 'failed' || name === 'interrupted') return 'Ese nombre es del motor.'
  if (name in record(agent.exits)) return 'El agente ya tiene esa salida.'
  return null
}

/** El agente con una salida nueva. `description` es lo que el modelo lee para elegirla. */
export function withExit(agent: Doc, exit: NewExit): Doc {
  const input = Object.fromEntries(exit.brings.map((field) => [field, { type: 'string' }]))
  const node: Doc = {
    description: exit.description,
    ...(exit.brings.length > 0 ? { input } : {}),
    ...(exit.optional ? { optional: true } : {}),
  }
  // Sin `exits`, el agente tenía `done`: al declarar la primera propia, `done` se declara también.
  const declared = record(agent.exits)
  const base = Object.keys(declared).length > 0 ? declared : { done: {} }
  return { ...agent, exits: { ...base, [exit.name]: node } }
}
