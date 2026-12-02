/**
 * Un evento de ia-flow tal como lo reparte `control.sock`: la misma forma que los envelopes de
 * pulse-githubd y pulse-slackd (docs/github.md de pulse-term, «Cada entrega como envelope»), con
 * `source: "ia-flow"`.
 */
import type { FlowType } from '../model/events.js'

export type Envelope = {
  seq: number
  source: 'ia-flow'
  at: number
  kind: 'event'
  type: FlowType
  ref?: string
  repo?: string
  payload: Record<string, unknown>
}
