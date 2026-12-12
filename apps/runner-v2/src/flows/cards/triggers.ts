/**
 * Los eventos del engine que una tarjeta conoce y cómo los ve una persona: salen del catálogo de
 * `@ia-flow/shared` (`TASK_EVENTS`). Al leer, cada evento es un disparador; al escribir una vía
 * nueva, cada disparador son sus eventos.
 */
import { type CardTrigger, TASK_EVENTS, TRIGGER_OF } from '@ia-flow/shared'

export const TRIGGERS: Readonly<Record<string, CardTrigger>> = TRIGGER_OF

/** Los eventos de un disparador en una vía nueva (`issue.opened` es la señal de un board sin
 *  `projects_v2_item`: la vía nueva escucha la del board). */
export function eventsOf(triggers: CardTrigger[]): string[] {
  return TASK_EVENTS.filter(
    (event) => triggers.includes(event.trigger) && event.type !== 'issue.opened',
  ).map((event) => event.type)
}
