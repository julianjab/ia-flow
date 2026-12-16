/** Todo lo que el runner le cuenta a quien comentó (`EngineOptions.feedback`): el acuse
 *  (`commentAcks`) y el aviso de lo que no corrió (`dropNotice`). */
import type { EventFeedback } from '@ia-flow/agent-engine'
import { type CommentAckPorts, commentAcks } from './commentAcks.js'
import { type DropNoticePorts, noticeDropped } from './dropNotice.js'

export function commentFeedback(ports: CommentAckPorts & DropNoticePorts): EventFeedback {
  return { ...commentAcks(ports), dropped: noticeDropped(ports) }
}
