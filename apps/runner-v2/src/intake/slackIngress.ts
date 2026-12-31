/**
 * Slack → engine, por Socket Mode: cada mensaje humano (mención, mensaje de un canal donde está el
 * bot o mensaje directo, `isDm`) se despacha como `slack.message`, el equivalente del
 * `github.<evento>` crudo de un webhook; abrir una pestaña de la app (Home o Mensajes, `tab`), como
 * `slack.home_opened`.
 * Acá no se interpreta nada: qué mensaje es un pedido, de qué task es un hilo y quién lo atiende es
 * trabajo de las pipelines de entrada (`on: [slack.message]`), igual que con GitHub.
 *
 *   @ia-flow/slack-socket (ack, dedupe, bots sólo en hilos) → engine.dispatch(slack.message)
 *
 * Si ninguna pipeline escucha el tipo, el evento se descarta en silencio: el bot recibe TODO lo que
 * se escribe en sus canales y anotarlo cada vez sólo haría ruido.
 */
import { createEvent, type DomainEvent } from '@ia-flow/agent-engine'
import type { EventFieldSchema } from '@ia-flow/agent-engine-definitions'
import type { SlackClient } from '@ia-flow/slack-api'
import {
  type SlackActionEvent,
  type SlackHomeOpenedEvent,
  SlackSocketClient,
  type SlackSocketEvent,
  type SlackSocketOptions,
} from '@ia-flow/slack-socket'
import { createLogger, describeError, errorAttributes } from '@ia-flow/telemetry'
import type { MountedRunner } from '../boot.js'
import { listenedTypes, SLACK_PREFIX } from './listening.js'
import type { SlackThreadRoot } from './slack.js'
import type { SlackClickSecrets } from './slackClickSecrets.js'
import { ChannelPrivacy, privacyOf } from './slackPrivacy.js'
import { ThreadRoots } from './slackRoot.js'

const telemetryLog = createLogger('ia-flow-runner-v2.slack')

export const SLACK_MESSAGE = 'slack.message'
export const SLACK_HOME_OPENED = 'slack.home_opened'
export const SLACK_ACTION = 'slack.action'

export interface SlackIngressOptions {
  /** El app token (`xapp-…`, `SLACK_APP_TOKEN`), o de dónde pedirlo. Sin él, no se levanta. */
  appToken: SlackSocketOptions['appToken']
  log: (line: string) => void
  /** Para inyectar `fetch`/`WebSocket`/`delay` en los tests. */
  socket?: Pick<SlackSocketOptions, 'fetchImpl' | 'webSocketImpl' | 'delay' | 'backoff'>
  /** Donde quedan los `response_url` de los clics (no van en el evento: es un secreto). */
  clickSecrets?: SlackClickSecrets
}

/** El scope de un mensaje: de dónde vino. Las pipelines globales lo completan con el del proyecto. */
export function slackScope(event: SlackSocketEvent): Record<string, string> {
  return {
    source: 'slack',
    channel: event.channel,
    ...(event.threadTs ? { thread: `${event.channel}:${event.threadTs}` } : {}),
  }
}

/**
 * Los campos del `slack.message` (`slackMessageEvent`), para el catálogo de eventos del runner: con
 * ellos el `when` de una pipeline sobre `slack.message` (el `intake-slack`) se valida al cargar.
 */
export const SLACK_MESSAGE_FIELDS: readonly EventFieldSchema[] = [
  { path: 'text', type: 'string' },
  { path: 'channel', type: 'string' },
  { path: 'author', type: 'string' },
  { path: 'ts', type: 'string' },
  { path: 'threadTs', type: 'string' },
  { path: 'isThreadReply', type: 'boolean' },
  { path: 'authorIsBot', type: 'boolean' },
  { path: 'isDm', type: 'boolean' },
  { path: 'channelType', type: 'string' },
  { path: 'isPrivate', type: 'boolean' },
  { path: 'threadKey', type: 'string' },
  { path: 'kind', type: 'string' },
  { path: 'eventId', type: 'string' },
  { path: 'mentions', type: 'list' },
  { path: 'mentionsBot', type: 'boolean' },
  { path: 'root.text', type: 'string' },
  { path: 'root.fromBot', type: 'boolean' },
  { path: 'root.fromSelf', type: 'boolean' },
  { path: 'root.mentionsSelf', type: 'boolean' },
  { path: 'root.author', type: 'string' },
]

/**
 * Los campos del `slack.home_opened` (`slackHomeOpenedEvent`), para el catálogo: un `when` sobre
 * `tab` (`home` o `messages`) o con un campo mal escrito se valida al cargar.
 */
export const SLACK_HOME_OPENED_FIELDS: readonly EventFieldSchema[] = [
  { path: 'user', type: 'string' },
  { path: 'tab', type: 'string' },
  { path: 'eventId', type: 'string' },
]

/**
 * Los campos del `slack.action` (`slackActionEvent`), para el catálogo: el `when` de la pipeline
 * que atiende los clics (p.ej. `actionId matches ^ia-flow\.proposal\.`) se valida al cargar.
 */
export const SLACK_ACTION_FIELDS: readonly EventFieldSchema[] = [
  { path: 'actionId', type: 'string' },
  { path: 'value', type: 'string' },
  { path: 'element', type: 'string' },
  { path: 'blockId', type: 'string' },
  { path: 'user', type: 'string' },
  { path: 'teamId', type: 'string' },
  { path: 'channel', type: 'string' },
  { path: 'messageTs', type: 'string' },
  { path: 'threadTs', type: 'string' },
  { path: 'actionTs', type: 'string' },
  { path: 'isDm', type: 'boolean' },
]

/** El prefijo de los `action_id` de los botones del runner (las propuestas): su `value` lleva un
 *  MAC y no va en el evento. */
const RUNNER_ACTION_PREFIX = 'ia-flow.'

/** Si el clic es en un botón del runner: su `value` queda en `SlackClickSecrets`, no en el evento. */
export const isRunnerAction = (actionId: string) => actionId.startsWith(RUNNER_ACTION_PREFIX)

/**
 * El `slack.action` de un clic: qué elemento (`actionId`), qué eligió (`value`), quién y en qué
 * mensaje. El `value` es un dato de quien hizo clic, como el texto de un mensaje: nada lo ejecuta.
 * El evento se guarda en la base y se ve en la bandeja, así que no lleva secretos: ni el
 * `response_url` (de un solo uso), ni el `value` de un botón del runner (lleva el MAC de una
 * propuesta), ni el `trigger_id`. Los dos primeros quedan en `SlackClickSecrets`.
 */
export function slackActionEvent(event: SlackActionEvent): DomainEvent<Record<string, unknown>> {
  return createEvent(
    SLACK_ACTION,
    {
      actionId: event.actionId,
      ...(isRunnerAction(event.actionId) ? {} : { value: event.value }),
      element: event.element,
      ...(event.blockId ? { blockId: event.blockId } : {}),
      user: event.user,
      ...(event.teamId ? { teamId: event.teamId } : {}),
      channel: event.channel,
      messageTs: event.messageTs,
      ...(event.threadTs ? { threadTs: event.threadTs } : {}),
      actionTs: event.actionTs,
      isDm: event.isDm,
    },
    {
      scope: {
        source: 'slack',
        channel: event.channel,
        user: event.user,
        ...(event.threadTs ? { thread: `${event.channel}:${event.threadTs}` } : {}),
      },
    },
  )
}

/** La conversación de un mensaje: su canal y el `ts` del raíz de su hilo (el suyo si no está en
 *  uno). Es la clave con la que un agente retoma su conversación (`conversation: slack.thread`). */
export function slackThreadKey(channel: string, rootTs: string): string {
  return `${channel}:${rootTs}`
}

/**
 * El `slack.message` de un mensaje: lo que trae y los hechos con los que una config decide si es
 * para este runner —`authorIsBot`, `mentionsBot` y, en una respuesta de hilo, `root` (quién abrió el
 * hilo, si menciona al runner, y su texto, de donde `resolve_task` saca la task)—. Nada se filtra
 * acá: lo decide el `when` de quien escucha `slack.message`.
 */
export function slackMessageEvent(
  event: SlackSocketEvent,
  botUserId: string | undefined,
  root?: SlackThreadRoot,
  /** Si el canal es privado (`ChannelPrivacy`). Default: lo que dicen su tipo y su id; si no
   *  alcanza, privado. */
  isPrivate: boolean = privacyOf(event.channel, event.channelType) ?? true,
): DomainEvent<Record<string, unknown>> {
  return createEvent(
    SLACK_MESSAGE,
    {
      text: event.text,
      channel: event.channel,
      author: event.user,
      ts: event.ts,
      ...(event.threadTs ? { threadTs: event.threadTs } : {}),
      isThreadReply: event.isThreadReply,
      authorIsBot: event.fromBot,
      isDm: event.isDm,
      ...(event.channelType ? { channelType: event.channelType } : {}),
      isPrivate,
      threadKey: slackThreadKey(event.channel, event.threadTs ?? event.ts),
      kind: event.kind,
      eventId: event.eventId,
      mentions: event.mentions,
      mentionsBot: botUserId !== undefined && event.mentions.includes(botUserId),
      ...(root ? { root } : {}),
    },
    { scope: slackScope(event) },
  )
}

/**
 * El `slack.home_opened` de alguien que abrió una pestaña de la app: `user` es su id de Slack y `tab`
 * cuál abrió. Las dos pasan: la de Mensajes se descarta, si hace falta, en el `when` de quien escucha.
 */
export function slackHomeOpenedEvent(
  event: SlackHomeOpenedEvent,
): DomainEvent<Record<string, unknown>> {
  return createEvent(
    SLACK_HOME_OPENED,
    { user: event.user, tab: event.tab, eventId: event.eventId },
    { scope: { source: 'slack', user: event.user } },
  )
}

export interface SlackIngress {
  stop(): void
}

/**
 * Levanta el ingreso de Slack. `undefined` si no hay app token. Que Slack no conteste o rechace el
 * token NO tumba el runner (los webhooks de GitHub siguen): queda logueado y sin ingreso.
 */
export async function startSlackIngress(
  mounted: Pick<MountedRunner, 'pipelines' | 'engine'>,
  slack: Pick<SlackClient, 'enabled' | 'botUserId' | 'replies'> &
    Partial<Pick<SlackClient, 'channelIsPrivate'>>,
  options: SlackIngressOptions,
): Promise<SlackIngress | undefined> {
  const { log } = options
  // El id del bot hace falta para no despertarse con lo que uno mismo publica; sin bot token se
  // sigue igual (de otros bots sólo pasan las respuestas de hilo, `parseSlackEvent`).
  const botUserId = slack.enabled ? await slack.botUserId().catch(() => undefined) : undefined
  const roots = new ThreadRoots(slack, botUserId)
  const channelIsPrivate = slack.channelIsPrivate?.bind(slack)
  const privacy = new ChannelPrivacy(
    slack.enabled && channelIsPrivate ? (channel) => channelIsPrivate(channel) : undefined,
  )
  /** El raíz del hilo de una respuesta: sin bot token, o si Slack no contesta, el evento va sin él. */
  const rootOf = async (event: SlackSocketEvent) => {
    if (!event.isThreadReply || !event.threadTs || !slack.enabled) return undefined
    return roots.of(event.channel, event.threadTs).catch((err: unknown) => {
      log(
        `  ${SLACK_MESSAGE} (${event.channel} ${event.ts}): no pude leer el raíz del hilo: ${describeError(err)}`,
      )
      return undefined
    })
  }

  /** Despacha `domain` si alguna pipeline escucha su tipo; un fallo se loguea y no corta nada. */
  const send = async (domain: DomainEvent<Record<string, unknown>>, where: string) => {
    if (!listenedTypes(mounted, [SLACK_PREFIX]).has(domain.type)) return
    try {
      await mounted.engine.dispatch(domain)
    } catch (err) {
      log(`  ${domain.type} (${where}): el despacho falló: ${describeError(err)}`)
      telemetryLog.error(`${domain.type}: el despacho falló`, {
        ...errorAttributes(err),
        'slack.where': where,
      })
    }
  }
  const dispatch = async (event: SlackSocketEvent) => {
    // Nada se pregunta a Slack si ninguna pipeline escucha el mensaje.
    if (!listenedTypes(mounted, [SLACK_PREFIX]).has(SLACK_MESSAGE)) return
    const [root, isPrivate] = await Promise.all([
      rootOf(event),
      privacy.of(event.channel, event.channelType),
    ])
    return send(
      slackMessageEvent(event, botUserId, root, isPrivate),
      `${event.channel} ${event.ts}`,
    )
  }
  const dispatchHome = (event: SlackHomeOpenedEvent) =>
    send(slackHomeOpenedEvent(event), event.user)
  const dispatchAction = (event: SlackActionEvent) => {
    options.clickSecrets?.remember(event, {
      ...(event.responseUrl ? { responseUrl: event.responseUrl } : {}),
      ...(isRunnerAction(event.actionId) ? { value: event.value } : {}),
    })
    return send(slackActionEvent(event), `${event.channel} ${event.actionId}`)
  }

  const socket = new SlackSocketClient({
    appToken: options.appToken,
    log,
    ...(botUserId ? { botUserId } : {}),
    ...options.socket,
    onEvent: dispatch,
    onHomeOpened: dispatchHome,
    onAction: dispatchAction,
  })
  if (!socket.enabled) return undefined
  try {
    await socket.start()
  } catch (err) {
    log(`→ aviso: Slack Socket Mode no arrancó: ${describeError(err)}`)
    return undefined
  }
  log('→ escuchando Slack por Socket Mode')
  return { stop: () => socket.stop() }
}
