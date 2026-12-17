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

export interface TranslatedConfig {
  config: Record<string, unknown>
  /** Las claves que se descartaron (sólo nombres) y el alias que se tradujo, para el log. */
  dropped: string[]
  aliased?: { from: string; to: string }
}

export function apiProviderConfig(
  raw: Record<string, unknown>,
  aliases: Record<string, string> = DEFAULT_MODEL_ALIASES,
): TranslatedConfig {
  const config: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(raw)) {
    if ((CLI_PERMISSION_KEYS as readonly string[]).includes(key)) {
      if (Array.isArray(value) && value.length === 0) continue
      throw new Error(
        `providerConfig.${key}: es del CLI y cambia lo que el agente puede hacer; la Messages API no ` +
          'lo puede cumplir. Corré este agente en un host con claude-cli, o sacalo de su remote:*.',
      )
    }
    if ((CLI_LAUNCH_KEYS as readonly string[]).includes(key)) dropped.push(key)
    else config[key] = value
  }
  const model = config.model
  if (typeof model !== 'string' || model.startsWith('claude-')) return { config, dropped }
  const to = aliases[model]
  if (!to) {
    throw new Error(
      `providerConfig.model: "${model}" no es un id de la Messages API ni un alias conocido ` +
        `(hay: ${Object.keys(aliases).sort().join(', ')}). Sumalo a providers.anthropic-api.modelAliases.`,
    )
  }
  config.model = to
  return { config, dropped, aliased: { from: model, to } }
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
