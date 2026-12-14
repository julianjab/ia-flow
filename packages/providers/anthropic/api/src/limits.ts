/**
 * Lo que el modelo ve de su tope de vueltas de tools (`maxToolRounds`): un aviso al llegar al
 * 75 %, al 90 % y en la última vuelta, para que planifique el cierre en vez de chocar con el
 * error. Va como bloque `text` del turno del usuario de esa vuelta, detrás de los `tool_result`:
 * queda en la conversación y no toca el prefijo cacheado.
 */
export interface ToolRoundsState {
  /** Las vueltas de tools ya hechas, contando la que acaba de terminar. */
  used: number
  /** `maxToolRounds` de la corrida. */
  max: number
  /** Las tools que cierran el turno (`submit_*`, sin `fail_turn`, que el aviso nombra aparte). */
  exits: string[]
}

/**
 * El aviso de la vuelta `used`, o `undefined` si no es un umbral. Sin estado: `used` sube de a
 * uno, así que cada umbral se cruza exactamente una vez. Si dos umbrales caen en la misma vuelta
 * (topes chicos) gana el más alto: la última, después el 90 %, después el 75 %.
 *
 * Con `used === max` el modelo todavía tiene UNA respuesta, pero sólo puede cerrar el turno: otra
 * tool cualquiera supera el tope y la corrida termina en error.
 */
export function toolRoundsNotice({ used, max, exits }: ToolRoundsState): string | undefined {
  if (used < 1 || used > max) return undefined
  // Enteros, no `0.9 * max`: 0.9 * 70 da 63.00000000000001 y el techo sería 64.
  const t90 = Math.ceil((max * 9) / 10)
  const t75 = Math.ceil((max * 3) / 4)
  if (used !== max && used !== t90 && used !== t75) return undefined
  const head = `[ia-flow: vuelta ${used}/${max} de tools, te quedan ${max - used}]`
  const closing =
    exits.length > 0
      ? `con ${exits.map((exit) => `\`${exit}\``).join(', ')} o \`fail_turn\``
      : undefined
  if (used === max) {
    return closing
      ? `${head} Esta es tu última vuelta de tools: tu próxima respuesta tiene que cerrar el turno ${closing}; cualquier otra tool corta la corrida con error.`
      : `${head} Esta es tu última vuelta de tools: en tu próxima respuesta respondé con lo que tengas; cualquier tool corta la corrida con error.`
  }
  return closing
    ? `${head} Dejá el trabajo pusheado/guardado y planificá cerrar ${closing}.`
    : `${head} Dejá el trabajo pusheado/guardado y planificá terminar: respondé con lo que tengas.`
}
