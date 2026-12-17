/**
 * Un host que corre con la Messages API (`host.provider: anthropic-api`) recibe el `providerConfig`
 * que el agente declaró para `remote:*`, y un `remote:*` se suele escribir para el CLI `claude`:
 * `model: opus` (un alias del CLI, no un id de la API), `env`, `timeoutMinutes`. La Messages API
 * rechaza lo que no conoce, así que cada corrida fallaba. Acá se traduce, sin cambiar qué puede
 * hacer el agente:
 *
 * - `model`: un id (`claude-…`) pasa tal cual; un alias se traduce con
 *   `providers.anthropic-api.modelAliases` (más los defaults). Un alias que no está falla y dice
 *   cuáles hay.
 * - Lo que sólo cambia CÓMO se lanza el CLI y no qué puede hacer —`mode`, `surface`, `env`,
 *   `timeoutMinutes`, `maxStopNudges`— se descarta, con una línea de log que nombra las claves (nunca
 *   los valores de `env`). El host respeta su propio tope de corrida; el runner, el suyo.
 * - Lo que cambia permisos o herramientas —`args` (cualquier flag del CLI: `--permission-mode`,
 *   `--allowedTools`…) y `disallowedTools`— no tiene equivalente en la Messages API (sus tools son
 *   las que manda el runner): si viene con algo, la corrida falla en vez de correr con más permisos
 *   que los pedidos.
 * - Lo que el agente pisa del host (`maxTokens`, `maxToolRounds`, `effort`, `model`…) lo paga la
 *   cuota de quien presta la máquina: `providers.anthropic-api.agentLimits` le pone topes y una
 *   lista de claves permitidas, y lo que se pasa hace fallar la corrida. Sin `agentLimits`, como
 *   siempre: el agente pisa clave por clave. Descartar `env` puede perder un tope que el agente
 *   pusiera ahí (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`): `agentLimits` es el lugar para tenerlo.
 * - `systemPrompts` del agente se SUMAN a los de la config del host (primero los del host), no los
 *   reemplazan.
 */

/** Del CLI, sólo de cómo se lanza: se descartan. */
export const CLI_LAUNCH_KEYS = [
  'mode',
  'surface',
  'env',
  'timeoutMinutes',
  'maxStopNudges',
] as const
/** Del CLI y de lo que el agente puede hacer: con valor, la corrida falla. */
export const CLI_PERMISSION_KEYS = ['args', 'disallowedTools'] as const

/** Los alias del CLI que los agentes usan hoy, con los ids que ya corren en la API. Lo demás (y
 *  cambiarlos) va en `providers.anthropic-api.modelAliases`. */
export const DEFAULT_MODEL_ALIASES: Record<string, string> = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
}

/** Los topes numéricos que puede tener `agentLimits.max` (`thinkingBudgetTokens` también vale para
 *  `thinking.budgetTokens`). */
export const LIMITED_NUMBERS = [
  'maxTokens',
  'maxToolRounds',
  'thinkingBudgetTokens',
  'taskBudgetTokens',
  'maxToolResultChars',
  'maxRetries',
  'maxPauseTurnRetries',
] as const

/** `providers.anthropic-api.agentLimits`: lo que un agente puede pedirle a este host. */
export interface AgentLimits {
  /** Las claves del `providerConfig` que el agente puede traer; las demás hacen fallar la corrida. */
  allow?: string[]
  /** Los modelos (ids, ya traducidos) que puede pedir. */
  models?: string[]
  /** Los `effort` que puede pedir. */
  effort?: string[]
  /** El máximo de cada número. */
  max?: Partial<Record<(typeof LIMITED_NUMBERS)[number], number>>
}

export interface TranslateOptions {
  aliases?: Record<string, string>
  limits?: AgentLimits
  /** Los `systemPrompts` de la config del host: los del agente se suman después. */
  hostSystemPrompts?: string[]
}

export interface TranslatedConfig {
  config: Record<string, unknown>
  /** Las claves que se descartaron (sólo nombres) y el alias que se tradujo, para el log. */
  dropped: string[]
  aliased?: { from: string; to: string }
}

export function apiProviderConfig(
  raw: Record<string, unknown>,
  options: TranslateOptions = {},
): TranslatedConfig {
  const { config, dropped } = withoutCliKeys(raw)
  const aliased = translateModel(config, options.aliases ?? DEFAULT_MODEL_ALIASES)
  if (Array.isArray(config.systemPrompts) && options.hostSystemPrompts?.length) {
    config.systemPrompts = [...options.hostSystemPrompts, ...(config.systemPrompts as string[])]
  }
  if (options.limits) {
    checkLimits(config, options.limits)
    // Con tope de `maxTokens`, el provider no puede pasarlo por su cuenta: su reintento ante una
    // respuesta cortada duplica `maxTokens` (hasta 128k).
    if (options.limits.max?.maxTokens !== undefined) config.bumpMaxTokensOnTruncation = false
  }
  return { config, dropped, ...(aliased ? { aliased } : {}) }
}

/** Fuera lo del CLI: lo de lanzamiento se descarta (con su nombre en `dropped`), lo de permisos con
 *  algo hace fallar la corrida. */
function withoutCliKeys(raw: Record<string, unknown>): {
  config: Record<string, unknown>
  dropped: string[]
} {
  const config: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(raw)) {
    const permission = (CLI_PERMISSION_KEYS as readonly string[]).includes(key)
    if (permission && !(Array.isArray(value) && value.length === 0)) {
      throw new Error(
        `providerConfig.${key}: es del CLI y cambia lo que el agente puede hacer; la Messages API no ` +
          'lo puede cumplir. Corré este agente en un host con claude-cli, o sacalo de su remote:*.',
      )
    }
    if (permission) continue
    if ((CLI_LAUNCH_KEYS as readonly string[]).includes(key)) dropped.push(key)
    else config[key] = value
  }
  return { config, dropped }
}

function translateModel(
  config: Record<string, unknown>,
  aliases: Record<string, string>,
): { from: string; to: string } | undefined {
  const model = config.model
  if (typeof model !== 'string' || model.startsWith('claude-')) return undefined
  // `hasOwn`: `model: constructor` no encuentra nada en el prototipo.
  const to = Object.hasOwn(aliases, model) ? aliases[model] : undefined
  if (!to) {
    throw new Error(
      `providerConfig.model: "${model}" no es un id de la Messages API ni un alias conocido ` +
        `(hay: ${Object.keys(aliases).sort().join(', ')}). Sumalo a providers.anthropic-api.modelAliases.`,
    )
  }
  config.model = to
  return { from: model, to }
}

/** Lo que el agente pide contra los topes del host: lo que se pasa hace fallar la corrida. */
function checkLimits(config: Record<string, unknown>, limits: AgentLimits): void {
  const why = disallowed(config, limits) ?? overCap(config, limits)
  if (why)
    throw new Error(`providerConfig: ${why} (providers.anthropic-api.agentLimits de este host)`)
}

/** Una clave, un modelo o un `effort` fuera de las listas del host. */
function disallowed(config: Record<string, unknown>, limits: AgentLimits): string | undefined {
  const extra = Object.keys(config).filter((key) => limits.allow && !limits.allow.includes(key))
  if (extra.length) return `este host no deja que un agente pida ${extra.join(', ')}`
  for (const [key, list, label] of [
    ['model', limits.models, 'el modelo'],
    ['effort', limits.effort, 'effort'],
  ] as const) {
    const value = config[key]
    if (list && typeof value === 'string' && !list.includes(value)) {
      return `${label} ${value} no está entre los permitidos (${list.join(', ')})`
    }
  }
  return undefined
}

/** Un número por encima de su tope (`thinking.budgetTokens` cuenta como `thinkingBudgetTokens`). */
function overCap(config: Record<string, unknown>, limits: AgentLimits): string | undefined {
  const thinking = (config.thinking as { budgetTokens?: unknown } | undefined)?.budgetTokens
  for (const key of LIMITED_NUMBERS) {
    const max = limits.max?.[key]
    if (max === undefined) continue
    const values = key === 'thinkingBudgetTokens' ? [config[key], thinking] : [config[key]]
    const over = values.find((value) => typeof value === 'number' && value > max)
    if (over !== undefined) return `${key} ${over} pasa el tope de ${max}`
  }
  return undefined
}

/** `providers.anthropic-api.modelAliases` de la config: un mapa alias → id, sumado a los defaults. */
export function modelAliasesOf(
  providerConfig: Record<string, unknown> | undefined,
): Record<string, string> {
  const raw = providerConfig?.modelAliases
  if (raw === undefined) return { ...DEFAULT_MODEL_ALIASES }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    Array.isArray(raw) ||
    Object.values(raw).some((value) => typeof value !== 'string' || !value.startsWith('claude-'))
  ) {
    throw new Error(
      'providers.anthropic-api.modelAliases: tiene que ser un mapa alias → id de modelo (claude-…)',
    )
  }
  return { ...DEFAULT_MODEL_ALIASES, ...(raw as Record<string, string>) }
}

const LIMIT_LISTS = ['allow', 'models', 'effort'] as const

/** `providers.anthropic-api.agentLimits` de la config, validado; `undefined` si no hay. */
export function agentLimitsOf(
  providerConfig: Record<string, unknown> | undefined,
): AgentLimits | undefined {
  const raw = providerConfig?.agentLimits
  if (raw === undefined) return undefined
  if (!isLimits(raw)) {
    throw new Error(
      'providers.anthropic-api.agentLimits: { allow?: [claves], models?: [ids], effort?: [niveles], ' +
        `max?: { ${LIMITED_NUMBERS.join(' | ')}: entero > 0 } }`,
    )
  }
  return raw
}

function isLimits(raw: unknown): raw is AgentLimits {
  if (!isRecord(raw)) return false
  if (
    Object.keys(raw).some(
      (key) => key !== 'max' && !(LIMIT_LISTS as readonly string[]).includes(key),
    )
  )
    return false
  const listsOk = LIMIT_LISTS.every((key) => raw[key] === undefined || isStringList(raw[key]))
  return listsOk && (raw.max === undefined || isMax(raw.max))
}

function isMax(raw: unknown): boolean {
  if (!isRecord(raw)) return false
  return Object.entries(raw).every(
    ([key, value]) =>
      (LIMITED_NUMBERS as readonly string[]).includes(key) &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value > 0,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/**
 * Lo que arma un host con la Messages API para cada corrida: alias → id, fuera lo del CLI, los
 * `systemPrompts` del agente sumados a los del host y los topes de `agentLimits`, con una línea de
 * log por corrida que lo cambió (claves, nunca valores). Valida la config del provider al armarse:
 * un `modelAliases` o `agentLimits` mal escrito rompe el arranque del host, no la primera corrida.
 */
export function apiConfigTranslator(
  providerConfig: Record<string, unknown> | undefined,
  log: (line: string) => void,
): (raw: Record<string, unknown>, agentId: string) => Record<string, unknown> {
  const aliases = modelAliasesOf(providerConfig)
  const limits = agentLimitsOf(providerConfig)
  const host = providerConfig?.systemPrompts
  const hostSystemPrompts = Array.isArray(host) ? (host as string[]) : undefined
  return (raw, agentId) => {
    const { config, dropped, aliased } = apiProviderConfig(raw, {
      aliases,
      ...(limits ? { limits } : {}),
      ...(hostSystemPrompts ? { hostSystemPrompts } : {}),
    })
    const notes = [
      ...(aliased ? [`model ${aliased.from} → ${aliased.to}`] : []),
      ...(dropped.length ? [`sin ${dropped.join(', ')} (son del CLI)`] : []),
    ]
    if (notes.length) log(`${agentId}: providerConfig para la Messages API: ${notes.join('; ')}`)
    return config
  }
}
