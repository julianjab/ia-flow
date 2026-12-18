/**
 * El mensaje de una propuesta en Slack, puro: TODO lo que se ejecuta (cada campo y los textos
 * completos), por qué, quién la pidió, hasta cuándo vale y los botones. Nada ejecutable queda
 * afuera: lo que no entra no se publica. Lo que escribió el modelo (label, motivo, título, labels,
 * cuerpo, comentario) va en bloques `plain_text`: Slack no le interpreta formato (`*`, `` ` ``,
 * `_`, `~`), links, menciones ni `<!channel>`, y sus saltos de línea no dibujan campos falsos.
 */
import { type AssistantProposal, proposalKind } from '@ia-flow/shared'

/** El `action_id` de los botones de una propuesta: `ia-flow.proposal.<choice>`. */
export const PROPOSAL_ACTION_PREFIX = 'ia-flow.proposal.'

export const CONFIRM = 'confirm'
export const CANCEL = 'cancel'

/** Lo que Slack acepta en el texto de una `section`, con margen. */
const SECTION_LIMIT = 2_900
/** Cuántas secciones puede ocupar lo que se ejecuta: el mensaje entero tiene un tope de 50 bloques. */
const MAX_SECTIONS = 40

/** Un texto para mrkdwn, sin nada que Slack interprete como link o mención. */
export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** La propuesta no entra entera en un mensaje de Slack: no se publica (se confirma en la web). */
export class ProposalTooLongError extends Error {}

/** `text` en trozos de hasta `SECTION_LIMIT`. */
function chunks(text: string): string[] {
  const out: string[] = []
  for (let at = 0; at < text.length; at += SECTION_LIMIT)
    out.push(text.slice(at, at + SECTION_LIMIT))
  return out.length > 0 ? out : ['']
}

/** Un valor de un campo en UNA línea: un salto del modelo no dibuja otro campo debajo. */
const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()

const list = (values: readonly string[] | undefined) =>
  values?.length ? values.map(oneLine).join(', ') : undefined

/** Una línea `Campo: valor`, o nada si el valor no está. */
const fact = (name: string, value: string | number | undefined) =>
  value === undefined || value === '' ? [] : [`${name}: ${oneLine(String(value))}`]

/** Los datos que se ejecutan (cada campo, sin recortar) y los textos largos aparte. */
function executable(proposal: AssistantProposal): {
  facts: string[]
  texts: Array<[string, string]>
} {
  switch (proposalKind(proposal)) {
    case 'issue': {
      const issue = proposal as Extract<AssistantProposal, { kind: 'issue' }>
      return {
        facts: [
          ...fact('Abrir un issue en', issue.repo),
          ...fact('Título', issue.title),
          ...fact('Labels', list(issue.labels)),
          ...fact('Board', issue.board?.project_id),
          ...fact('Columna', issue.board ? (issue.board.status ?? 'la de entrada') : undefined),
        ],
        texts: [['Cuerpo', issue.body]],
      }
    }
    case 'add_to_board': {
      const add = proposal as Extract<AssistantProposal, { kind: 'add_to_board' }>
      return {
        facts: [
          ...fact('Sumar al board', add.issue),
          ...fact('Board', add.project_id),
          ...fact('Columna', add.status ?? 'la de entrada'),
        ],
        texts: [],
      }
    }
    case 'move': {
      const move = proposal as Extract<AssistantProposal, { kind: 'move' }>
      return {
        facts: [
          ...fact('Tarea', move.ref),
          ...fact('Mover a la columna', move.status),
          ...fact('Desde', move.from),
        ],
        texts: [],
      }
    }
    case 'labels': {
      const labels = proposal as Extract<AssistantProposal, { kind: 'labels' }>
      return {
        facts: [
          ...fact('Tarea', labels.ref),
          ...fact('Poner', list(labels.add)),
          ...fact('Sacar', list(labels.remove)),
        ],
        texts: [],
      }
    }
    default: {
      const action = proposal as Extract<AssistantProposal, { action: string }>
      return {
        facts: [
          ...fact('Tarea', action.ref),
          ...fact('Acción', action.action),
          ...fact('PR', action.pr ? `#${action.pr}` : undefined),
        ],
        texts: action.comment ? [['Comentario', action.comment]] : [],
      }
    }
  }
}

/** Un bloque de texto que Slack muestra TAL CUAL: sin formato, links, menciones ni emojis. */
const plain = (text: string) => ({ type: 'plain_text', text, emoji: false })

/**
 * Los bloques con TODO lo que se ejecuta: cada campo (repo, columna, labels, acción…), uno por línea,
 * y los textos (cuerpo, comentario) completos, partidos en trozos si hace falta. Todo lo que viene
 * del modelo va como `plain_text`: un `*`, un `` ` `` o un salto no dibujan un campo falso. Lo que no
 * se ve no se confirma: si no entra en un mensaje, tira `ProposalTooLongError` y no se publica.
 */
export function proposalSections(proposal: AssistantProposal): unknown[] {
  const { facts, texts } = executable(proposal)
  const sections: string[] = [[oneLine(proposal.label), ...facts].join('\n')]
  for (const [name, text] of texts) {
    chunks(text).forEach((part, i) => {
      sections.push(i === 0 ? `${name}:\n${part}` : part)
    })
  }
  if (sections.length > MAX_SECTIONS || sections.some((section) => section.length > 3_000)) {
    throw new ProposalTooLongError(
      'La propuesta es demasiado larga para mostrarla entera en Slack: no se publicó. Pedile a la persona que la confirme desde la web del runner.',
    )
  }
  return sections.map((text) => ({ type: 'section', text: plain(text) }))
}

const sectionBlocks = (proposal: AssistantProposal) => proposalSections(proposal)

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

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
    text: `Propuesta: ${escapeMrkdwn(oneLine(proposal.label))}`,
    blocks: [
      ...sectionBlocks(proposal),
      ...(proposal.reason.trim()
        ? [
            {
              type: 'context',
              elements: [plain(oneLine(clip(proposal.reason, 300)))],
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
      ...sectionBlocks(proposal),
      { type: 'context', elements: [{ type: 'mrkdwn', text: line }] },
    ],
  }
}
