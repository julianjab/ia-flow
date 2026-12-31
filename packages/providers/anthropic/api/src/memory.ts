/**
 * La conversación que se guarda ENTRE ejecuciones (`conversation:` de un agente,
 * `Provider.keepConversation`). No es la de un checkpoint: ésa se retoma en la misma corrida, con
 * las mismas tools; ésta, días después, quizás con otras tools, otro modelo u otros MCP. Por eso se
 * guarda como TEXTO:
 *
 *   - Cada `tool_use` (local, MCP o server tool) queda como «[Llamaste a la tool `x` con …]» y cada
 *     resultado como «[Resultado de `x`] …», recortado a `maxToolResultChars`. Una tool que ya no
 *     existe no rompe nada: no hay `tool_use` que la API tenga que parear con una definición, ni un
 *     `mcp_tool_use` que pida un `mcp_servers` que ya no está, ni `tool_reference` colgadas.
 *   - El `thinking` no se guarda: su firma es de ese modelo, y en un turno ya cerrado la API lo
 *     descarta igual.
 *   - Una imagen queda como «[imagen]».
 *   - Si igual pesa más que `maxTokens` (estimado: 4 caracteres por token), se cortan los mensajes
 *     más viejos y quedan los últimos; el primero que queda lo dice. Resumir lo viejo con el modelo
 *     (compactar) todavía no está.
 *
 * Los turnos siguen alternando usuario/asistente: cada mensaje se convierte en uno.
 */
import type { ConversationLimits, KeptConversation } from '@ia-flow/agent-engine'
import type { AnthropicContentBlock } from './AnthropicClient.js'
import type { AnthropicMessage } from './runConfig.js'

/** Cuántos caracteres son un token, para estimar el tamaño. */
const CHARS_PER_TOKEN = 4

/** Los mensajes que quedan siempre, aunque solos pasen el tope: el último intercambio. */
const MIN_KEPT_MESSAGES = 2

/** Lo que se muestra de la entrada de una tool. */
const MAX_TOOL_INPUT_CHARS = 1_000

/** Un bloque de la API como texto para el historial, o `undefined` si no se guarda. */
function blockText(
  block: AnthropicContentBlock,
  names: Map<string, string>,
  maxResultChars: number,
): string | undefined {
  switch (block.type) {
    case 'text':
      return block.text
    case 'thinking':
    case 'redacted_thinking':
      return undefined
    case 'image':
      return '[imagen]'
    case 'tool_use':
    case 'mcp_tool_use':
    case 'server_tool_use': {
      if (block.id && block.name) names.set(block.id, block.name)
      const server = block.server_name ? ` (MCP ${block.server_name})` : ''
      const input = clip(JSON.stringify(block.input ?? {}), MAX_TOOL_INPUT_CHARS)
      return `[Llamaste a la tool \`${block.name ?? '?'}\`${server} con ${input}]`
    }
    default: {
      if (block.tool_use_id === undefined) return undefined
      // `tool_result`, `mcp_tool_result`, `tool_search_tool_result`, `web_search_tool_result`…
      const name = names.get(block.tool_use_id) ?? 'una tool'
      const error = block.is_error ? ' (error)' : ''
      return `[Resultado de \`${name}\`${error}]\n${clip(resultText(block.content), maxResultChars)}`
    }
  }
}

/** El texto de un resultado: un string, bloques de texto (las imágenes, como `[imagen]`) o, de una
 *  server tool, su JSON. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const block = part as { type?: unknown; text?: unknown }
        if (block.type === 'text' && typeof block.text === 'string') return block.text
        if (block.type === 'image') return '[imagen]'
        return JSON.stringify(part)
      })
      .join('\n')
  }
  return content === undefined ? '' : JSON.stringify(content)
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}… [recortado: ${text.length - max} caracteres más]`
}

/** Un mensaje como texto. Uno que se queda sin nada (sólo pensó) deja un marcador: la API no
 *  acepta un mensaje vacío. */
function asText(
  message: AnthropicMessage,
  names: Map<string, string>,
  maxResultChars: number,
): AnthropicMessage {
  if (typeof message.content === 'string') return { role: message.role, content: message.content }
  const blocks = Array.isArray(message.content) ? (message.content as AnthropicContentBlock[]) : []
  const texts = blocks
    .map((block) => blockText(block, names, maxResultChars))
    .filter((text): text is string => text !== undefined && text !== '')
  return { role: message.role, content: texts.length > 0 ? texts.join('\n\n') : '(…)' }
}

/** Los tokens estimados de una conversación ya en texto. */
export function estimateTokens(messages: AnthropicMessage[]): number {
  const chars = messages.reduce((total, message) => total + String(message.content).length, 0)
  return Math.ceil(chars / CHARS_PER_TOKEN)
}

/**
 * Sin los mensajes más viejos hasta que entre en `maxTokens` (quedan al menos los últimos dos). El
 * primero que queda es siempre del usuario, y avisa cuántos se cortaron.
 */
function withinTokens(messages: AnthropicMessage[], maxTokens: number): AnthropicMessage[] {
  if (estimateTokens(messages) <= maxTokens) return messages
  // Dónde puede empezar lo que queda: un mensaje del usuario que no sea el primero.
  const starts = messages
    .map((message, index) => (index > 0 && message.role === 'user' ? index : -1))
    .filter((index) => index > 0)
  const fitting = starts.find((index) => estimateTokens(messages.slice(index)) <= maxTokens)
  // Si ni así entra, quedan los últimos (al menos `MIN_KEPT_MESSAGES`, si se puede).
  const fallback =
    [...starts].reverse().find((index) => messages.length - index >= MIN_KEPT_MESSAGES) ??
    starts.at(-1)
  const start = fitting ?? fallback
  if (start === undefined) return messages
  const [first, ...rest] = messages.slice(start)
  if (!first) return messages
  const note = `[Se recortó el historial más viejo de esta conversación: ${start} mensajes.]`
  return [{ role: 'user', content: `${note}\n\n${String(first.content)}` }, ...rest]
}

/** `Provider.keepConversation` de `AnthropicProvider`: ver el comentario del módulo. */
export function keepConversation(
  conversation: unknown,
  limits: ConversationLimits,
): KeptConversation | undefined {
  if (!Array.isArray(conversation) || conversation.length === 0) return undefined
  const names = new Map<string, string>()
  const messages = (conversation as AnthropicMessage[])
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => asText(message, names, limits.maxToolResultChars))
  const merged = mergeSameRole(messages)
  if (merged.length === 0) return undefined
  const kept = withinTokens(merged, limits.maxTokens)
  return { conversation: kept, turns: kept.length }
}

/** Dos mensajes seguidos del mismo rol (no debería pasar, pero una conversación vieja puede
 *  traerlo) quedan en uno: la API pide alternar. */
function mergeSameRole(messages: AnthropicMessage[]): AnthropicMessage[] {
  const merged: AnthropicMessage[] = []
  for (const message of messages) {
    const last = merged.at(-1)
    if (last && last.role === message.role) {
      merged[merged.length - 1] = {
        role: last.role,
        content: `${String(last.content)}\n\n${String(message.content)}`,
      }
    } else merged.push(message)
  }
  return merged
}
