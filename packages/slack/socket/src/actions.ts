/**
 * De un sobre `interactive` de tipo `block_actions` (un clic en un botón o una opción de un menú de
 * un mensaje) a lo que el runner necesita — puro, sin I/O. Sólo los elementos `button` y
 * `static_select` de un MENSAJE: los de un modal o de la Home no traen canal ni mensaje, y no hay
 * nada que confirmar con ellos.
 *
 * El `value` (o la opción elegida) viaja tal cual: lo que significa lo decide quien lo recibe, y
 * nunca debería ser algo que se ejecuta — un clic es un dato del usuario, como el texto de un
 * mensaje.
 */

/** Un clic en un mensaje del bot. */
export interface SlackActionEvent {
  kind: 'block_action'
  /** El `action_id` del elemento (lo eligió quien publicó el mensaje). */
  actionId: string
  /** El `value` del botón, o el de la opción elegida en un `static_select`. */
  value: string
  /** `button` o `static_select`. */
  element: 'button' | 'static_select'
  /** El `block_id` del bloque del elemento, si lo trae. */
  blockId?: string
  /** El id de Slack de quien hizo clic (`U…`). */
  user: string
  /** El workspace de quien hizo clic. */
  teamId?: string
  channel: string
  /** El `ts` del mensaje que tiene el botón. */
  messageTs: string
  /** El `ts` del raíz del hilo del mensaje, si está en un hilo. */
  threadTs?: string
  /** El clic: único por elemento y momento. Slack lo repite si reintenta la entrega. */
  actionTs: string
  /** Es un mensaje directo con el bot (el canal es un `D…`). */
  isDm: boolean
  /** Para contestar sólo a quien hizo clic, o reemplazar el mensaje. Es un secreto de un solo
   *  uso: no se loguea. */
  responseUrl?: string
  /** Para abrir un modal (vence a los 3 s). */
  triggerId?: string
}

interface RawAction {
  type?: unknown
  action_id?: unknown
  block_id?: unknown
  value?: unknown
  action_ts?: unknown
  selected_option?: { value?: unknown } | null
}

interface RawBlockActions {
  type?: unknown
  user?: { id?: unknown; team_id?: unknown } | null
  team?: { id?: unknown } | null
  channel?: { id?: unknown } | null
  container?: {
    type?: unknown
    channel_id?: unknown
    message_ts?: unknown
    thread_ts?: unknown
  } | null
  message?: { ts?: unknown; thread_ts?: unknown } | null
  response_url?: unknown
  trigger_id?: unknown
  actions?: unknown
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** Lo que eligió la persona en el elemento, o `undefined` si no es uno de los que pasan. */
function choiceOf(
  action: RawAction,
): { element: SlackActionEvent['element']; value: string } | undefined {
  if (action.type === 'button') {
    const value = str(action.value)
    return value ? { element: 'button', value } : undefined
  }
  if (action.type === 'static_select') {
    const value = str(action.selected_option?.value)
    return value ? { element: 'static_select', value } : undefined
  }
  return undefined
}

/**
 * Los clics de un payload `block_actions`, uno por elemento (Slack manda uno por vez, pero el
 * formato admite varios). Vacío si es otro tipo de interacción, no viene de un mensaje, o le falta
 * quién, dónde o qué. Los de `botUserId` (un clic que no puede hacer un bot) se descartan igual.
 */
export function parseSlackBlockActions(
  payload: unknown,
  options: { botUserId?: string } = {},
): SlackActionEvent[] {
  const body = payload as RawBlockActions | null | undefined
  if (body?.type !== 'block_actions') return []
  const container = body.container
  if (container?.type !== 'message') return []
  const user = str(body.user?.id)
  const channel = str(container.channel_id) ?? str(body.channel?.id)
  const messageTs = str(container.message_ts) ?? str(body.message?.ts)
  if (!user || !channel || !messageTs || user === options.botUserId) return []
  const threadTs = str(container.thread_ts) ?? str(body.message?.thread_ts)
  const teamId = str(body.user?.team_id) ?? str(body.team?.id)
  const responseUrl = str(body.response_url)
  const triggerId = str(body.trigger_id)
  const actions = Array.isArray(body.actions) ? (body.actions as RawAction[]) : []
  return actions.flatMap((action): SlackActionEvent[] => {
    const actionId = str(action.action_id)
    const actionTs = str(action.action_ts)
    const choice = choiceOf(action)
    if (!actionId || !actionTs || !choice) return []
    const blockId = str(action.block_id)
    return [
      {
        kind: 'block_action',
        actionId,
        value: choice.value,
        element: choice.element,
        ...(blockId ? { blockId } : {}),
        user,
        ...(teamId ? { teamId } : {}),
        channel,
        messageTs,
        ...(threadTs && threadTs !== messageTs ? { threadTs } : {}),
        actionTs,
        isDm: channel.startsWith('D'),
        ...(responseUrl ? { responseUrl } : {}),
        ...(triggerId ? { triggerId } : {}),
      },
    ]
  })
}
