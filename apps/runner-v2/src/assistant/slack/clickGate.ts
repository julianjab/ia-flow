/**
 * Si un clic en el botón de una propuesta puede decidirla — puro, sin I/O. Se revisa en este orden,
 * y lo primero que falla corta: nada se ejecuta.
 *
 * 1. el `value` tiene la forma `<id>.<choice>.<mac>` y el `action_id` es el de esa opción;
 * 2. la fila existe, se firmó con la clave de ahora, el MAC —recalculado con los datos de la
 *    fila— cierra (un `value` armado o de otra propuesta, no) y el hash de lo que se va a ejecutar
 *    (`payload_json`, recalculado) es el que firmó el MAC: una fila editada en la base, no;
 * 3. la opción es una de las que guardó la fila;
 * 4. el clic viene del mensaje original (mismo canal y mismo `ts`: un mensaje reenviado o copiado
 *    tiene otro);
 * 5. no venció y sigue pendiente;
 * 6. quien hizo clic tiene login de GitHub (`slack.users`) y, con `confirmBy: requester`, es quien
 *    la pidió.
 *
 * El permiso de escritura en el repo no se mira acá: lo pregunta el runner a GitHub después.
 */
import { githubLoginOf, type SlackUserDirectory } from '@ia-flow/slack-api'
import { PROPOSAL_ACTION_PREFIX } from './proposalMessage.js'
import { ProposalSigner, payloadHash } from './proposalSigner.js'
import type { SlackProposalRow } from './SlackProposalStore.js'

/** Lo que trae el `slack.action` del clic. */
export interface ProposalClick {
  actionId: string
  value: string
  user: string
  channel: string
  messageTs: string
}

export type GateResult =
  | { ok: true; row: SlackProposalRow; choice: string; login: string }
  | {
      ok: false
      /** `invalid`: no es un botón válido; `expired`: venció (o cambió la clave); `decided`: ya se
       *  decidió; `unknown_user`: no está en `slack.users`; `not_allowed`: no puede decidirla. */
      reason: 'invalid' | 'expired' | 'decided' | 'unknown_user' | 'not_allowed'
      row?: SlackProposalRow
    }

export interface GateDeps {
  get(id: string): SlackProposalRow | undefined
  signer: ProposalSigner
  users: SlackUserDirectory
  confirmBy: 'requester' | 'writer'
  now: number
}

export function gateClick(click: ProposalClick, deps: GateDeps): GateResult {
  const parsed = ProposalSigner.parse(click.value)
  if (!parsed || click.actionId !== `${PROPOSAL_ACTION_PREFIX}${parsed.choice}`) {
    return { ok: false, reason: 'invalid' }
  }
  const row = deps.get(parsed.id)
  if (!row) return { ok: false, reason: 'invalid' }
  // Firmada con otra clave (rotada, regenerada): vence, nunca se ejecuta con la nueva.
  if (row.key_id !== deps.signer.keyId) return { ok: false, reason: 'expired', row }
  const binding = {
    id: row.id,
    choice: parsed.choice,
    channel: row.channel,
    requester: row.requester,
    payloadHash: row.payload_hash,
    expiresAt: row.expires_at,
  }
  if (!deps.signer.verify(binding, parsed.mac)) return { ok: false, reason: 'invalid' }
  if (!payloadMatches(row)) return { ok: false, reason: 'invalid' }
  if (!row.choices.includes(parsed.choice)) return { ok: false, reason: 'invalid' }
  if (!row.message_ts || click.channel !== row.channel || click.messageTs !== row.message_ts) {
    return { ok: false, reason: 'invalid' }
  }
  if (row.status !== 'pending') {
    return { ok: false, reason: row.status === 'expired' ? 'expired' : 'decided', row }
  }
  if (deps.now >= row.expires_at) return { ok: false, reason: 'expired', row }
  const login = githubLoginOf(click.user, deps.users)
  if (!login) return { ok: false, reason: 'unknown_user', row }
  if (deps.confirmBy === 'requester' && click.user !== row.requester) {
    return { ok: false, reason: 'not_allowed', row }
  }
  return { ok: true, row, choice: parsed.choice, login }
}

/** Que lo que se va a ejecutar (`payload_json`) sea lo que se firmó (`payload_hash`). */
function payloadMatches(row: SlackProposalRow): boolean {
  try {
    return payloadHash(JSON.parse(row.payload_json)) === row.payload_hash
  } catch {
    return false
  }
}
