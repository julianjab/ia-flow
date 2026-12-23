/**
 * Contestar un clic por su `response_url`: un efímero para quien hizo clic, o reemplazar el mensaje
 * del botón. Es el camino de reserva —el preferido es `chat.update`/`chat.postEphemeral` con el bot
 * token—, para cuando el bot no puede publicar en ese canal.
 *
 * El `response_url` es un secreto de un solo uso que llega del sobre: sólo se le hace POST si es
 * `https://hooks.slack.com/…` (un sobre que trajera otra URL no puede hacer que el runner pegue a
 * cualquier lado) y nunca se escribe en un error ni en un log.
 */

const SLACK_HOOKS_HOST = 'hooks.slack.com'
const DEFAULT_TIMEOUT_MS = 5_000

/** Si `url` es un `response_url` de Slack al que se le puede contestar. */
export function isSlackResponseUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === SLACK_HOOKS_HOST &&
      parsed.port === '' &&
      parsed.username === '' &&
      parsed.password === ''
    )
  } catch {
    return false
  }
}

export interface SlackResponseMessage {
  text: string
  blocks?: unknown[]
  /** `ephemeral` (default): lo ve sólo quien hizo clic. `in_channel`: un mensaje para todos. */
  responseType?: 'ephemeral' | 'in_channel'
  /** Reemplaza el mensaje del botón en vez de agregar uno. */
  replaceOriginal?: boolean
}

/** POST al `response_url`. Tira sin nombrar la URL si no es de Slack, si tarda o si contesta mal. */
export async function respondToSlackAction(
  responseUrl: string,
  message: SlackResponseMessage,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
  if (!isSlackResponseUrl(responseUrl)) {
    throw new Error('Slack response_url: no es una URL de hooks.slack.com, no se usa')
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const response = await fetchImpl(responseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      text: message.text,
      ...(message.blocks ? { blocks: message.blocks } : {}),
      response_type: message.responseType ?? 'ephemeral',
      ...(message.replaceOriginal ? { replace_original: true } : {}),
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  }).catch((error: unknown) => {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    throw new Error(
      `Slack response_url: ${timedOut ? 'no contestó a tiempo' : 'falló la conexión'}`,
    )
  })
  if (!response.ok) throw new Error(`Slack response_url: HTTP ${response.status}`)
}
