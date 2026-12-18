import type { SourceDocs } from './SourceBuilder.js'

/**
 * Los agentes que pueden recibir el pedido de una persona en una conversación: los que usa una
 * pipeline que escucha Slack (`on: slack.*`), en cualquier paso (rutas, grupos, `onError`…), y los
 * que la fuente nombra en `capabilities` (el asistente). Por id, con por qué. Un agente así no
 * puede tener subagentes que escriben (`agents.<n>.allowWrite`): lo movería lo que escribió
 * cualquiera.
 */
export function conversationalAgents(
  docs: Pick<SourceDocs, 'source' | 'pipelines'>,
): Map<string, string[]> {
  const found = new Map<string, string[]>()
  const add = (agent: string, why: string) => found.set(agent, [...(found.get(agent) ?? []), why])
  for (const { doc } of docs.pipelines) {
    const slack = (doc.on ?? []).filter((on: string) => on.startsWith('slack.'))
    if (slack.length === 0) continue
    for (const agent of agentsIn(doc)) add(agent, `la pipeline ${doc.id} (on: ${slack.join(', ')})`)
  }
  const capabilities = (docs.source.doc as { capabilities?: unknown }).capabilities
  for (const agent of agentsIn(capabilities)) add(agent, 'capabilities de la fuente')
  return found
}

/** Los ids de agente que nombra un documento en cualquier nivel (`{ agent: <id> }`). */
function agentsIn(node: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) agentsIn(item, found)
    return found
  }
  if (node === null || typeof node !== 'object') return found
  const record = node as Record<string, unknown>
  if (typeof record.agent === 'string') found.add(record.agent)
  for (const value of Object.values(record)) agentsIn(value, found)
  return found
}
