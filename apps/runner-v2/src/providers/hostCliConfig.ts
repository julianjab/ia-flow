/**
 * Un host que corre el CLI `claude` (`claude-cli`, sin ventana o en tmux) ejecuta en SU máquina con
 * la config que viaja del runner: `args` (flags del CLI tal cual), `env` (variables de la sesión),
 * `disallowedTools`, `mode`, `surface`. Sin un límite del lado del host, un agente —o un prompt
 * injection que cambie la config— decidiría con qué permisos corre `claude` en la laptop de una
 * persona (`--dangerously-skip-permissions`, `disallowedTools: []`).
 *
 * `providers.<id>.agentLimits` de la config del host dice qué puede pedir un agente:
 *
 * - `allow`: las claves del `providerConfig` que puede traer.
 * - `args`: los flags permitidos, tal cual (cada elemento de `args` tiene que estar en la lista).
 *   Se compara elemento por elemento, no por parejas: con `[--a, x, --b, y]` también pasa
 *   `[--a, y]`. Para fijar un valor, listalo pegado a su flag (`--effort=high`).
 * - `env`: los nombres de variable permitidos.
 * - `models`: los modelos permitidos.
 * - `max.timeoutMinutes`: el tope de la corrida.
 *
 * Un host con identidad de GitHub (la máquina de una persona) parte de `IDENTITY_DEFAULTS`, que son
 * cerrados: sin `args`, sin `disallowedTools`, sin cambiar `mode` ni `surface`, sólo las variables
 * de `SAFE_ENV`, los modelos de siempre y un tope de tiempo. Su `agentLimits` los pisa **clave por
 * clave**: escribir sólo `models` restringe el modelo y deja el resto cerrado. Un host del token
 * compartido (un pod del deploy) usa sólo su `agentLimits`, y sin él sigue como siempre. En los
 * dos, una variable `IA_FLOW_*` en `env` no pasa nunca. Lo que se pasa hace fallar la corrida.
 */

/** Las variables que un agente puede fijar en la sesión de un host de una persona, por defecto:
 *  las de cómo compacta y cuánto escribe, ninguna de permisos ni de red. */
export const SAFE_ENV = [
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'MAX_THINKING_TOKENS',
] as const

export interface CliLimits {
  allow?: string[]
  args?: string[]
  env?: string[]
  models?: string[]
  max?: { timeoutMinutes?: number }
}

/** Lo que un host con identidad (la máquina de una persona) deja pedir si no dice otra cosa. */
export const IDENTITY_DEFAULTS: CliLimits = {
  allow: ['model', 'env', 'timeoutMinutes', 'maxStopNudges'],
  args: [],
  env: [...SAFE_ENV],
  // Los alias del CLI y sus ids: lo que piden los agentes. Otro modelo lo abre el host.
  models: ['opus', 'sonnet', 'haiku', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  max: { timeoutMinutes: 240 },
}

/** Los límites de un host: los suyos y, si es de una persona, `IDENTITY_DEFAULTS` en cada clave que
 *  no escribió (también dentro de `max`). */
export function effectiveLimits(
  own: CliLimits | undefined,
  identity: boolean,
): CliLimits | undefined {
  if (!identity) return own
  return { ...IDENTITY_DEFAULTS, ...own, max: { ...IDENTITY_DEFAULTS.max, ...own?.max } }
}

/** `providers.<id>.agentLimits` de la config del host, validado; `undefined` si no hay. */
export function cliLimitsOf(
  providerConfig: Record<string, unknown> | undefined,
): CliLimits | undefined {
  const raw = providerConfig?.agentLimits
  if (raw === undefined) return undefined
  if (!isCliLimits(raw)) {
    throw new Error(
      'agentLimits de claude-cli: { allow?: [claves], args?: [flags], env?: [nombres], ' +
        'models?: [ids], max?: { timeoutMinutes: entero > 0 } }',
    )
  }
  return raw
}

const LIST_KEYS = ['allow', 'args', 'env', 'models']

function isCliLimits(raw: unknown): raw is CliLimits {
  if (!isRecord(raw)) return false
  if (Object.keys(raw).some((key) => key !== 'max' && !LIST_KEYS.includes(key))) return false
  const lists = LIST_KEYS.every((key) => raw[key] === undefined || isStringList(raw[key]))
  return lists && (raw.max === undefined || isMax(raw.max))
}

function isMax(raw: unknown): boolean {
  if (!isRecord(raw) || Object.keys(raw).some((key) => key !== 'timeoutMinutes')) return false
  const timeout = raw.timeoutMinutes
  return timeout === undefined || (Number.isInteger(timeout) && (timeout as number) > 0)
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** Por qué `config` pide algo que el host no deja, o `undefined` si pasa. */
export function cliViolation(
  config: Record<string, unknown>,
  limits: CliLimits | undefined,
): string | undefined {
  // Siempre, con o sin límites: una variable de ia-flow no se fija desde la config de un agente.
  const env = isRecord(config.env) ? Object.keys(config.env) : []
  const iaFlow = env.find((name) => name.toUpperCase().startsWith('IA_FLOW_'))
  if (iaFlow) return `env ${iaFlow}: las variables IA_FLOW_* no se fijan desde un agente`
  if (!limits) return undefined
  const extra = limits.allow
    ? Object.keys(config).filter((key) => !limits.allow?.includes(key))
    : []
  if (extra.length) return `este host no deja que un agente pida ${extra.join(', ')}`
  const args = Array.isArray(config.args) ? (config.args as unknown[]).map(String) : []
  const badArg = limits.args ? args.find((arg) => !limits.args?.includes(arg)) : undefined
  if (badArg !== undefined) return `el flag ${JSON.stringify(badArg)} no está entre los permitidos`
  const badEnv = limits.env ? env.find((name) => !limits.env?.includes(name)) : undefined
  if (badEnv) return `la variable ${badEnv} no está entre las permitidas`
  const model = config.model
  if (limits.models && typeof model === 'string' && !limits.models.includes(model)) {
    return `el modelo ${model} no está entre los permitidos (${limits.models.join(', ')})`
  }
  const timeout = config.timeoutMinutes
  const maxTimeout = limits.max?.timeoutMinutes
  if (typeof timeout === 'number' && maxTimeout !== undefined && timeout > maxTimeout) {
    return `timeoutMinutes ${timeout} pasa el tope de ${maxTimeout}`
  }
  return undefined
}

/**
 * Lo que arma un host con claude-cli para cada corrida: la config que viajó, si cabe en sus
 * límites; si no, la corrida falla diciendo qué se pasó (nombres, nunca valores). `identity`: el
 * host se suscribe con identidad de GitHub (es la máquina de una persona): parte de
 * `IDENTITY_DEFAULTS`, y su `agentLimits` los pisa clave por clave. Valida los límites al armarse: uno mal escrito no
 * deja arrancar el host.
 */
export function cliConfigGuard(
  providerConfig: Record<string, unknown> | undefined,
  identity: boolean,
): (raw: Record<string, unknown>, agentId: string) => Record<string, unknown> {
  const limits = effectiveLimits(cliLimitsOf(providerConfig), identity)
  return (raw, agentId) => {
    const why = cliViolation(raw, limits)
    if (why) throw new Error(`${agentId}: providerConfig: ${why} (agentLimits de este host)`)
    return raw
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
