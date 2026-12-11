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
