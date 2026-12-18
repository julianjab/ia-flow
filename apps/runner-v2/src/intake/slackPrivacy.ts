/**
 * Si un mensaje de Slack es de un canal privado: un DM (`im`), un DM de grupo (`mpim`) o un canal
 * privado (`group`). Es lo que decide quién puede retomar la conversación de un agente
 * (`conversation:`): en uno privado, sólo quien la abrió.
 *
 * Cómo se sabe, en orden, sin llamar a Slack si se puede:
 *
 *   1. El `channel_type` del evento: lo trae todo `message` (`im`, `mpim`, `group`, `channel`).
 *   2. Lo aprendido de un evento anterior del mismo canal (`ChannelPrivacy` lo recuerda).
 *   3. El prefijo del id: `D…` es un DM, `G…` un canal privado o un DM de grupo viejo. Un `C…` no
 *      dice nada: los canales privados nuevos también empiezan con `C`.
 *   4. Sólo si nada de eso alcanza (un `app_mention`, que no trae `channel_type`, en un `C…` que el
 *      runner todavía no vio): `conversations.info`, una vez por canal.
 *
 * Si no se puede saber (sin bot token, sin el scope, Slack no contesta), es PRIVADO: el error
 * cierra, y lo peor que pasa es que otra persona del hilo arranque una conversación aparte.
 */
import type { SlackChannelType } from '@ia-flow/slack-socket'

/** Lo que dicen el tipo y el id del canal, sin llamar a Slack; `undefined` si no alcanza. */
export function privacyOf(channel: string, channelType?: SlackChannelType): boolean | undefined {
  if (channelType) return channelType !== 'channel'
  if (channel.startsWith('D') || channel.startsWith('G')) return true
  return undefined
}

/** Cuánto vale lo que se sabe de un canal (un público puede pasar a privado). */
const TTL_MS = 60 * 60_000
/** Cuántos canales recuerda. */
const MAX_CHANNELS = 1_000

export class ChannelPrivacy {
  private readonly known = new Map<string, { at: number; isPrivate: boolean }>()

  constructor(
    /** `conversations.info`; sin él (sin bot token), lo desconocido es privado. */
    private readonly lookup?: (channel: string) => Promise<boolean>,
    private readonly now: () => number = Date.now,
  ) {}

  /** Si el canal es privado (ver el comentario del módulo). */
  async of(channel: string, channelType?: SlackChannelType): Promise<boolean> {
    const told = privacyOf(channel, channelType)
    if (told !== undefined) {
      this.remember(channel, told)
      return told
    }
    const hit = this.known.get(channel)
    if (hit && this.now() - hit.at < TTL_MS) return hit.isPrivate
    if (!this.lookup) return true
    try {
      const isPrivate = await this.lookup(channel)
      this.remember(channel, isPrivate)
      return isPrivate
    } catch {
      // No se cachea: la próxima vez se vuelve a preguntar.
      return true
    }
  }

  private remember(channel: string, isPrivate: boolean): void {
    this.known.delete(channel)
    this.known.set(channel, { at: this.now(), isPrivate })
    while (this.known.size > MAX_CHANNELS) {
      const oldest = this.known.keys().next().value
      if (oldest === undefined) break
      this.known.delete(oldest)
    }
  }
}
