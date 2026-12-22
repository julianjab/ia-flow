/**
 * `slack_confirm_proposal`: el paso de la pipeline que atiende los clics en las propuestas del
 * asistente (`on: [slack.action]`). Decide con lo que guardó el runner (`SlackProposals.click`): no
 * tiene input —un `with:` no puede cambiar qué se ejecuta ni a nombre de quién— y del evento sólo
 * lee el clic crudo (`actionId`, `user`, `teamId`, `channel`, `messageTs`, `actionTs`). El `value`
 * del botón (con el MAC) no viaja en el evento: lo guardó el ingreso (`SlackClickSecrets`) y se
 * toma una vez. Un botón que no es de una propuesta se ignora.
 */
import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { PROPOSAL_ACTION_PREFIX } from '../assistant/slack/proposalMessage.js'
import type { ClickOutcome, SlackProposals } from '../assistant/slack/SlackProposals.js'
import type { SlackClickSecrets } from '../intake/slackClickSecrets.js'

const Input = z.strictObject({})

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

export class SlackConfirmProposalAction extends Action<typeof Input, ClickOutcome> {
  readonly description =
    'Decide la propuesta del botón que se tocó en Slack (Confirmar o Cancelar), con lo que guardó el runner. Sin input: el clic sale del evento.'
  readonly input = Input

  constructor(
    private readonly proposals: Pick<SlackProposals, 'click'>,
    private readonly secrets: Pick<SlackClickSecrets, 'takeValue'>,
  ) {
    super({ id: 'slack_confirm_proposal' })
  }

  async execute(
    _input: z.infer<typeof Input>,
    ctx: PipelineExecutionContext,
  ): Promise<ClickOutcome> {
    if (ctx.event.type !== 'slack.action') {
      throw new Error('slack_confirm_proposal: sólo atiende un slack.action (un clic en Slack)')
    }
    const raw = (ctx.event.payload ?? {}) as Record<string, unknown>
    const actionId = str(raw.actionId)
    const user = str(raw.user)
    const channel = str(raw.channel)
    const messageTs = str(raw.messageTs)
    const actionTs = str(raw.actionTs)
    if (!actionId?.startsWith(PROPOSAL_ACTION_PREFIX)) return 'ignored'
    if (!user || !channel || !messageTs || !actionTs) return 'ignored'
    // Sin `value` (un replay, un clic de antes de un reinicio) no verifica: se contesta «no válido».
    const value = this.secrets.takeValue({ channel, actionTs, user }) ?? ''
    const threadTs = str(raw.threadTs)
    const teamId = str(raw.teamId)
    return this.proposals.click({
      actionId,
      value,
      user,
      ...(teamId ? { teamId } : {}),
      channel,
      messageTs,
      actionTs,
      ...(threadTs ? { threadTs } : {}),
    })
  }
}
