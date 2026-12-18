/**
 * El mensaje de una propuesta en Slack, puro: qué se propone, por qué, quién la pidió, hasta cuándo
 * vale y los botones. Lo que escribió el modelo (label, motivo, título, comentario) se escapa: en
 * Slack `<…>` es un link, una mención o un `<!channel>`, y un texto propuesto no puede taguear a
 * nadie ni disfrazar un link.
 */
import { type AssistantProposal, proposalKind } from '@ia-flow/shared'

/** El `action_id` de los botones de una propuesta: `ia-flow.proposal.<choice>`. */
export const PROPOSAL_ACTION_PREFIX = 'ia-flow.proposal.'

export const CONFIRM = 'confirm'
export const CANCEL = 'cancel'

const EXCERPT = 600

/** Un texto para mrkdwn, sin nada que Slack interprete como link o mención. */
export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const clip = (text: string, max = EXCERPT) => (text.length > max ? `${text.slice(0, max)}…` : text)

/** Qué se ejecuta, en una o dos líneas. */
export function proposalSummary(proposal: AssistantProposal): string {
  const label = escapeMrkdwn(proposal.label)
  switch (proposalKind(proposal)) {
    case 'issue': {
      const issue = proposal as Extract<AssistantProposal, { kind: 'issue' }>
      return `*${label}*\n*${escapeMrkdwn(issue.title)}*\n${escapeMrkdwn(clip(issue.body))}`
    }
    case 'add_to_board': {
      const add = proposal as Extract<AssistantProposal, { kind: 'add_to_board' }>
      return `*${label}*: ${escapeMrkdwn(add.issue)}`
    }
    case 'action': {
      const action = proposal as Extract<AssistantProposal, { action: string }>
      const comment = action.comment ? `\n> ${escapeMrkdwn(clip(action.comment))}` : ''
      return `*${label}* en ${escapeMrkdwn(action.ref)}${comment}`
    }
    default: {
      const onTask = proposal as { ref: string }
      return `*${label}* en ${escapeMrkdwn(onTask.ref)}`
    }
  }
}

export interface ProposalMessageInput {
  proposal: AssistantProposal
  requester: string
  /** Vencimiento (epoch ms). */
  expiresAt: number
  /** `requester`: sólo quien la pidió confirma; `writer`: cualquiera con permiso. */
  confirmBy: 'requester' | 'writer'
  /** El `value` firmado de cada botón. */
  values: { confirm: string; cancel: string }
}

const time = (ms: number) => `<!date^${Math.floor(ms / 1000)}^{time}|${new Date(ms).toISOString()}>`

/** `text` (la notificación) y `blocks` del mensaje con Confirmar y Cancelar. */
export function proposalMessage(input: ProposalMessageInput): { text: string; blocks: unknown[] } {
  const { proposal, requester } = input
  const who =
    input.confirmBy === 'requester'
      ? `Sólo <@${requester}> puede confirmarla`
      : 'La confirma quien tenga permiso de escritura en el repo'
  return {
    text: `Propuesta: ${escapeMrkdwn(proposal.label)}`,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: proposalSummary(proposal) } },
      ...(proposal.reason.trim()
        ? [
            {
              type: 'context',
              elements: [{ type: 'mrkdwn', text: escapeMrkdwn(clip(proposal.reason, 300)) }],
            },
          ]
        : []),
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            style: 'primary',
            action_id: `${PROPOSAL_ACTION_PREFIX}${CONFIRM}`,
            text: { type: 'plain_text', text: 'Confirmar' },
            value: input.values.confirm,
          },
          {
            type: 'button',
            action_id: `${PROPOSAL_ACTION_PREFIX}${CANCEL}`,
            text: { type: 'plain_text', text: 'Cancelar' },
            value: input.values.cancel,
          },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Pedida por <@${requester}>. ${who}, hasta las ${time(input.expiresAt)}. No está hecha hasta que alguien confirme.`,
          },
        ],
      },
    ],
  }
}

/** El mensaje que reemplaza al de los botones cuando ya se decidió (o venció). */
export function decidedMessage(
  proposal: AssistantProposal,
  line: string,
): { text: string; blocks: unknown[] } {
  return {
    text: line,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: proposalSummary(proposal) } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: line }] },
    ],
  }
}
