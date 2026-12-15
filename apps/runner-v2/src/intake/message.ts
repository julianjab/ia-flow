/**
 * Cómo lee un agente un evento que le llegó mientras corre (sus `injects`): el engine no sabe qué
 * es un comentario o una review, así que el texto lo arma `resolve_task` en `payload.message` y el
 * engine lo toma de ahí (`formatMessage: '{{message}}'` en runner.yaml). Corto y con quién lo dijo
 * — va al lado de su trabajo en curso, no reemplaza el brief.
 */
type Payload = Record<string, unknown>

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** `issue.pr_conflict`: qué entró a la base y, si fue un hermano de la épica, de quién. */
function prConflict(payload: Payload): string {
  return `El PR de esta tarea quedó en conflicto con la rama base: se mergeó ${text(payload.mergedPr)}${payload.mergedChild ? `, de ${text(payload.mergedChild)} (hermana en la épica ${text(payload.epic)})` : ''}. Traé la base (\`git fetch origin && git merge origin/<base>\`; el worktree ya arranca con \`origin/<base>\` al día, así que si tu \`git fetch\` no tiene credenciales mergeá ese), resolvé los conflictos conservando los dos cambios, corré la puerta previa al push y pusheá.`
}

export function eventMessage(type: string, payload: Payload): string {
  const pr = (payload.pr as { number?: number } | undefined)?.number
  const where = pr ? ` en el PR #${pr}` : ''

  switch (type) {
    case 'issue_comment':
      return `Comentario de @${text(payload.author) || 'alguien'}${where}:\n${text(payload.body)}`
    case 'issue.answered':
      return `@${text(payload.author) || 'alguien'} contestó en la tarea trabada (${text(payload.label)}):\n${text(payload.body)}`
    case 'pull_request_review': {
      const state = text(payload.state).toLowerCase()
      const verdict =
        state === 'changes_requested'
          ? 'pidió cambios'
          : state === 'approved'
            ? 'aprobó'
            : 'comentó'
      const body = text(payload.body)
      return `@${text(payload.reviewer) || 'alguien'} ${verdict}${where}${body ? `:\n${body}` : '.'}`
    }
    case 'issue.child_closed':
      return `Se cerró el sub-issue ${text(payload.child)} (${text(payload.stateReason) || 'completed'}).`
    case 'issue.pr_conflict':
      return prConflict(payload)
    case 'issue.base_merged':
      return `Se mergeó ${text(payload.mergedPr)}, el prerrequisito sobre cuya rama (\`${text(payload.from)}\`) estaba apilado el PR de esta tarea: ahora apunta a \`${text(payload.to)}\`. Traé esa rama (\`git fetch origin && git merge origin/${text(payload.to)}\`); en un conflicto sobre lo del prerrequisito vale lo que ya entró. Corré la puerta previa al push y pusheá.`
    case 'issue.child_labeled':
      return `El sub-issue ${text(payload.child)} recibió el label \`${text(payload.label)}\`.`
    case 'issue.child_status_changed':
      return `El sub-issue ${text(payload.child)} pasó a ${text(payload.to) || 'otra columna'}.`
    case 'check_suite':
    case 'workflow_run':
      return `El CI${where} terminó en ${text(payload.conclusion) || 'un estado desconocido'}.`
    default:
      return `Evento ${type}${where}.`
  }
}
