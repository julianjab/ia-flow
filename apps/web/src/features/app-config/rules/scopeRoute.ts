import type { AppScopeKind } from '@ia-flow/shared'
import type { ScopeRef } from '../api'

/** El ámbito de una ruta `configurar/:inst/:kind/:scope/…`, o `null` si la ruta no es válida. */
export function scopeOfParams(
  params: Record<string, string | string[] | undefined>,
): ScopeRef | null {
  const installationId = Number(params.inst)
  const kind = params.kind
  const id = params.scope
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return null
  if (kind !== 'repo' && kind !== 'project') return null
  if (typeof id !== 'string' || !id) return null
  return { installationId, kind: kind as AppScopeKind, id }
}
