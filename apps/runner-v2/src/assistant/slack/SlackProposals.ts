/**
 * Las propuestas del asistente en Slack: en vez de rechazarlas (nadie mira una web desde Slack), se
 * publican como un mensaje con Confirmar y Cancelar en el DM o el hilo de donde vino el pedido, y se
 * guardan YA validadas (`SlackProposalStore`). Un clic (`slack.action`) las decide:
 *
 *   clic → `gateClick` (firma, fila, mensaje original, vencimiento, quién) → permiso de escritura
 *   del login en el repo (GitHub, falla cerrado) → `claim` atómico (una sola vez) → ejecutar por el
 *   mismo camino que la web (que revalida la tarea) → el mensaje sin botones, con quién y qué pasó.
 *
 * Lo que se ejecuta sale de la fila, nunca del sobre ni del modelo. La ejecución va con la
 * identidad del runner A NOMBRE de quien hizo clic: queda su login en la fila, la traza y el log, y
 * el mensaje dice «confirmada por»; en GitHub el autor visible es el runner (desde Slack no hay
 * token de la persona).
 *
 * Se arma al montar el runner y se conecta a la bandeja al servir (`connect`), como el asistente.
 */
import { randomBytes } from 'node:crypto'
import { type AssistantProposal, AssistantProposalSchema, proposalKind } from '@ia-flow/shared'
import { respondToSlackAction, type SlackClient, type SlackUserDirectory } from '@ia-flow/slack-api'
import { createLogger, describeError } from '@ia-flow/telemetry'
import type { SlackProposalSettings } from '../../config/RunnerConfig.js'
import { type GateResult, gateClick, type ProposalClick } from './clickGate.js'
import { ClickLimiter } from './clickLimiter.js'
import {
  CANCEL,
  CONFIRM,
  decidedMessage,
  escapeMrkdwn,
  proposalMessage,
} from './proposalMessage.js'
import { type ProposalSigner, payloadHash } from './proposalSigner.js'
import type { SlackProposalStore } from './SlackProposalStore.js'

/** Dónde se pidió: el DM o el hilo, y quién (su usuario de Slack). */
export interface SlackRequester {
  channel: string
  threadTs?: string
  user: string
}

/** Cómo se ejecuta lo propuesto: lo conecta la bandeja (`mountInbox`). */
export interface SlackProposalExecutor {
  /** El repo donde se mide el permiso de quien hace clic. */
  repoOf(proposal: AssistantProposal): { owner: string; repo: string }
  /** Que `login` pueda escribir en el repo; tira si no o si no se puede saber (falla cerrado). */
  assertCanPush(target: { owner: string; repo: string }, login: string): Promise<void>
  /** Lo ejecuta a nombre de `by.login`, revalidando la tarea; devuelve qué pasó o tira por qué no.
   *  `by.link` es el mensaje de Slack donde se confirmó: va al pie de lo que se escribe. */
  execute(proposal: AssistantProposal, by: { login: string; link?: string }): Promise<string>
}

export interface SlackProposalsOptions {
  slack: Pick<
    SlackClient,
    'enabled' | 'postMessage' | 'updateMessage' | 'postEphemeral' | 'permalink' | 'teamId'
  >
  users: SlackUserDirectory
  settings: SlackProposalSettings
  /** El firmante de los botones; una función para cargar la clave recién al primer uso. */
  signer: ProposalSigner | (() => ProposalSigner)
  /** El `response_url` del clic (no viaja en el evento): reserva si el efímero no sale. */
  clickSecrets?: {
    take(click: { channel: string; actionTs: string; user: string }): string | undefined
  }
  now?: () => number
  fetchImpl?: typeof fetch
}

/** Por qué un clic no pasó `gateClick`. */
type GateRefusal = Extract<GateResult, { ok: false }>['reason']

/** Lo que pasó con un clic: para el paso de la pipeline y sus tests. */
export type ClickOutcome =
  | 'ignored'
  | 'limited'
  | GateRefusal
  | 'denied'
  | 'cancelled'
  | 'done'
  | 'failed'

const SLACK_USER = /^[UW][A-Z0-9]{2,}$/

/** Lo que ve quien hizo clic, por qué no pasó. Sin detalles de la propuesta: puede no ser suya. */
const REFUSAL: Record<string, string> = {
  invalid: 'Este botón no es válido.',
  expired: 'Esta propuesta venció. Pedila de nuevo.',
  decided: 'Esta propuesta ya fue decidida.',
  unknown_user:
    'No sé quién sos en GitHub: tu usuario de Slack no está en `slack.users` del runner.',
  not_allowed: 'No podés decidir esta propuesta.',
  denied: 'No podés decidir esta propuesta.',
}

export class SlackProposals {
  private readonly log = createLogger('runner.slack-proposals')
  private store?: SlackProposalStore
  private executor?: SlackProposalExecutor
  private readonly limiter = new ClickLimiter()

  constructor(private readonly options: SlackProposalsOptions) {}

  connect(deps: { store: SlackProposalStore; executor: SlackProposalExecutor }): void {
    this.store = deps.store
    this.executor = deps.executor
  }

  /** Si `channel`/`ts` es el mensaje de una propuesta: sólo el runner lo edita (`slack_update_message`
   *  no puede sacarle los botones ni escribir «Confirmada» encima). Sin conectar, no se sabe: sí. */
  holdsMessage(channel: string, ts: string): boolean {
    return this.store ? this.store.holdsMessage(channel, ts) : true
  }

  /** Si se puede publicar: hay bot token y la bandeja está conectada. */
  get available(): boolean {
    return this.options.slack.enabled && this.store !== undefined && this.executor !== undefined
  }

  private signer(): ProposalSigner {
    const { signer } = this.options
    return typeof signer === 'function' ? signer() : signer
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  /**
   * Publica `proposal` (ya validada por quien la arma) como un mensaje con botones donde se pidió.
   * Devuelve lo que lee el modelo. Tira si no se puede: sin Slack, con demasiadas pendientes.
   */
  async publish(proposal: AssistantProposal, requester: SlackRequester): Promise<string> {
    const store = this.store
    if (!store || !this.available) {
      throw new Error('Desde Slack no se pueden proponer cambios: falta el bot token o la bandeja')
    }
    if (!SLACK_USER.test(requester.user)) throw new Error('No sé quién pidió esto en Slack')
    const { settings } = this.options
    const signer = this.signer()
    const now = this.now()
    if (store.pendingCount({ requester: requester.user }, now) >= settings.maxPendingPerUser) {
      throw new Error(
        `Ya hay ${settings.maxPendingPerUser} propuestas esperando a esta persona: que decida esas primero`,
      )
    }
    if (store.pendingCount({ channel: requester.channel }, now) >= settings.maxPendingPerChannel) {
      throw new Error('Hay demasiadas propuestas esperando en este canal: que se decidan primero')
    }
    const id = randomBytes(16).toString('hex')
    const stored = { ...proposal, id }
    const hash = payloadHash(stored)
    const expiresAt = now + settings.ttlMinutes * 60_000
    const bind = (choice: string) =>
      signer.sign({
        id,
        choice,
        channel: requester.channel,
        requester: requester.user,
        payloadHash: hash,
        expiresAt,
      })
    // El mensaje primero: si lo que se ejecuta no entra entero en Slack, no queda ninguna fila.
    const message = proposalMessage({
      proposal: stored,
      requester: requester.user,
      expiresAt,
      confirmBy: settings.confirmBy,
      values: { confirm: bind(CONFIRM), cancel: bind(CANCEL) },
    })
    const login = this.loginOf(requester.user)
    store.add({
      id,
      expires_at: expiresAt,
      key_id: signer.keyId,
      channel: requester.channel,
      ...(requester.threadTs ? { thread_ts: requester.threadTs } : {}),
      requester: requester.user,
      ...(login ? { requester_login: login } : {}),
      ...('ref' in stored ? { ref: stored.ref } : {}),
      kind: proposalKind(stored),
      payload_json: JSON.stringify(stored),
      payload_hash: hash,
      choices: [CONFIRM, CANCEL],
    })
    try {
      const posted = await this.options.slack.postMessage({
        channel: requester.channel,
        ...(requester.threadTs ? { threadTs: requester.threadTs } : {}),
        ...message,
      })
      store.published(id, posted.ts)
    } catch (err) {
      store.expire(id)
      throw new Error(`No pude publicar la propuesta en Slack: ${describeError(err)}`)
    }
    return 'Propuesta publicada en Slack con Confirmar y Cancelar. NO está hecha: la persona decide con un clic. No la repitas en tu respuesta.'
  }

  private loginOf(user: string): string | undefined {
    return Object.entries(this.options.users).find(([, member]) => member.id === user)?.[0]
  }

  /** Un clic en un botón de una propuesta (`slack.action`). Cualquier otro botón se ignora. */
  async click(
    click: ProposalClick & { actionTs: string; threadTs?: string; teamId?: string },
  ): Promise<ClickOutcome> {
    const store = this.store
    const executor = this.executor
    if (!store || !executor) return 'ignored'
    if (!this.limiter.allow(click.user, click.value, this.now())) return 'limited'
    // Alguien de otro workspace (un canal compartido) no decide, aunque su id coincida con uno de
    // `slack.users`. Si no se sabe cuál es el del bot, nadie.
    const team = await this.options.slack.teamId().catch(() => undefined)
    if (!team || click.teamId !== team) {
      await this.refuse(click, 'not_allowed')
      return 'not_allowed'
    }
    const gate = gateClick(click, {
      get: (id) => store.get(id),
      signer: this.signer(),
      users: this.options.users,
      confirmBy: this.options.settings.confirmBy,
      now: this.now(),
    })
    if (!gate.ok) {
      if (gate.reason === 'expired' && gate.row?.status === 'pending') {
        store.expire(gate.row.id)
        await this.replace(gate.row, '⌛ Venció sin que nadie la decidiera.')
      }
      await this.refuse(click, gate.reason)
      return gate.reason
    }
    return this.decide(click, gate, store, executor)
  }

  /** Un clic que pasó `gateClick`: el permiso, el `claim` y la ejecución. */
  private async decide(
    click: ProposalClick & { actionTs: string; threadTs?: string },
    { row, choice, login }: Extract<GateResult, { ok: true }>,
    store: SlackProposalStore,
    executor: SlackProposalExecutor,
  ): Promise<ClickOutcome> {
    const proposal = AssistantProposalSchema.parse(JSON.parse(row.payload_json))
    const by = { login, slack: click.user }
    // Quien la pidió puede cancelarla siempre; todo lo demás pide permiso de escritura en el repo.
    if (!(choice === CANCEL && click.user === row.requester)) {
      try {
        await executor.assertCanPush(executor.repoOf(proposal), login)
      } catch (err) {
        this.log.info(`${login}: clic sin permiso en la propuesta ${row.id}: ${describeError(err)}`)
        await this.refuse(click, 'denied')
        return 'denied'
      }
    }
    if (choice === CANCEL) {
      if (!store.claim(row.id, 'cancelled', by)) return this.lost(click)
      await this.replace(row, `Cancelada por <@${click.user}> (${login}).`)
      return 'cancelled'
    }
    if (!store.claim(row.id, 'executing', by)) return this.lost(click)
    this.log.info(`${login}: confirmó desde Slack la propuesta ${row.id} (${row.kind})`, {
      'ia.github.login': login,
      'ia.slack.proposal': row.id,
      ...(row.ref ? { 'ia.issue': row.ref } : {}),
    })
    try {
      const link = await this.options.slack
        .permalink(row.channel, row.message_ts as string)
        .catch(() => undefined)
      const result = await executor.execute(proposal, { login, ...(link ? { link } : {}) })
      store.finish(row.id, 'done', result)
      await this.replace(
        row,
        `✅ Confirmada por <@${click.user}> (${login}): ${escapeMrkdwn(result)}`,
      )
      return 'done'
    } catch (err) {
      const why = describeError(err)
      store.finish(row.id, 'failed', why)
      await this.replace(
        row,
        `⚠️ <@${click.user}> (${login}) la confirmó, pero no se pudo: ${escapeMrkdwn(why)}`,
      )
      return 'failed'
    }
  }

  /** Otro clic la decidió entre que se miró y se tomó. */
  private async lost(click: ProposalClick & { actionTs: string }): Promise<ClickOutcome> {
    await this.refuse(click, 'decided')
    return 'decided'
  }

  /** El mensaje de la propuesta sin botones, con lo que pasó. Si Slack no deja, queda en el log. */
  private async replace(
    row: { id: string; channel: string; message_ts?: string; payload_json: string },
    line: string,
  ) {
    if (!row.message_ts) return
    const proposal = AssistantProposalSchema.parse(JSON.parse(row.payload_json))
    await this.options.slack
      .updateMessage({
        channel: row.channel,
        ts: row.message_ts,
        ...decidedMessage(proposal, line),
      })
      .catch((err: unknown) => {
        this.log.warn(
          `no pude actualizar el mensaje de la propuesta ${row.id}: ${describeError(err)}`,
        )
      })
  }

  /** Un efímero para quien hizo clic; si el bot no puede, por el `response_url` del clic. */
  private async refuse(
    click: ProposalClick & { actionTs: string; threadTs?: string },
    reason: string,
  ): Promise<void> {
    const text = REFUSAL[reason] ?? REFUSAL.invalid ?? ''
    const responseUrl = this.options.clickSecrets?.take(click)
    try {
      await this.options.slack.postEphemeral({
        channel: click.channel,
        user: click.user,
        text,
        ...(click.threadTs ? { threadTs: click.threadTs } : {}),
      })
    } catch (err) {
      if (!responseUrl) {
        this.log.warn(`no pude avisarle a ${click.user} por qué no: ${describeError(err)}`)
        return
      }
      await respondToSlackAction(
        responseUrl,
        { text },
        {
          ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
        },
      ).catch((fallback: unknown) => {
        this.log.warn(`no pude avisarle a ${click.user} por qué no: ${describeError(fallback)}`)
      })
    }
  }
}
