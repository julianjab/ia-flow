/**
 * Los eventos del engine que una tarjeta conoce, y cómo los ve una persona. Al leer, cada evento
 * es un disparador; al escribir una vía nueva, cada disparador son sus eventos.
 */
import type { CardTrigger } from './card.js'

export const TRIGGERS: Record<string, CardTrigger> = {
  'issue.status_changed': 'arrive',
  'issue.created': 'created',
  'issue.opened': 'created',
  'projects_v2_item.edited': 'card_edited',
  issue_comment: 'comment',
  check_suite: 'ci',
  workflow_run: 'ci',
  pull_request_review: 'pr_review',
  pull_request: 'pull_request',
  'issue.labeled': 'labeled',
  'issue.unlabeled': 'unlabeled',
  'issue.unblocked': 'unblocked',
  'issue.blockers_refined': 'blockers_refined',
  'issue.related_merged': 'related_merged',
  'issue.pr_conflict': 'pr_conflict',
  'issue.base_merged': 'base_merged',
  'issue.child_status_changed': 'child_status_changed',
  'issue.child_labeled': 'child_labeled',
  'issue.child_closed': 'child_closed',
}

/** Los eventos de un disparador en una vía nueva (`issue.opened` es el alias viejo de `created`). */
export function eventsOf(triggers: CardTrigger[]): string[] {
  return Object.entries(TRIGGERS)
    .filter(([event, trigger]) => triggers.includes(trigger) && event !== 'issue.opened')
    .map(([event]) => event)
}
