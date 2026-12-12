/**
 * `actor`: quién causó un evento crudo, como campo de primer nivel del payload, para que un `when`
 * lo lea igual venga de GitHub o de Slack (`actor neq {{runner.bot}}`, «No es eco»). En GitHub es
 * `sender.login`; en Slack, el autor del mensaje. Un payload que ya trae `actor` no se pisa.
 */

/** El payload con `actor`, si se sabe quién lo causó. */
export function withActor(
  payload: Record<string, unknown>,
  actor: unknown,
): Record<string, unknown> {
  if (typeof actor !== 'string' || actor.length === 0 || 'actor' in payload) return payload
  return { ...payload, actor }
}

/** El de un webhook de GitHub: `sender.login`. */
export function githubActor(payload: Record<string, unknown>): Record<string, unknown> {
  const sender = payload.sender as { login?: unknown } | undefined
  return withActor(payload, sender?.login)
}

/** El campo con los segundos desde la última escritura del runner sobre el objeto del evento
 *  (`RunnerWrites`): «No es eco» lo lee. Ausente si el runner nunca escribió ahí. */
export const RUNNER_WRITE_AGE = 'edad_escritura_runner'

/** Los segundos desde la última escritura del runner sobre el objeto de un payload, si escribió. */
export type WriteAge = (payload: Record<string, unknown>) => number | undefined

/** El payload con `edad_escritura_runner`, si el runner escribió en su objeto. */
export function withWriteAge(
  payload: Record<string, unknown>,
  age: number | undefined,
): Record<string, unknown> {
  if (age === undefined || RUNNER_WRITE_AGE in payload) return payload
  return { ...payload, [RUNNER_WRITE_AGE]: age }
}
