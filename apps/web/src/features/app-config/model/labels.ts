// Los nombres cortos que pone la App (el schema no tiene `label`): las comparaciones de «Sólo si».
// Los avisos y sus datos traen el suyo del runner (`EventTypeInfo.label`, `EventFieldInfo.label`);
// sin él, se muestra el id crudo.

/** Las comparaciones del combo, en el orden del SPEC. `in`/`notIn` no están: son «es» / «no es»
 *  con varios valores (ver `conditions.ts`). */
export const OPS: readonly { op: string; label: string }[] = [
  { op: 'eq', label: 'es' },
  { op: 'neq', label: 'no es' },
  { op: 'contains', label: 'contiene' },
  { op: 'notContains', label: 'no contiene' },
  { op: 'matches', label: 'coincide con' },
  { op: 'exists', label: 'existe' },
  { op: 'notExists', label: 'no existe' },
  { op: 'gt', label: 'mayor que' },
  { op: 'gte', label: 'al menos' },
  { op: 'lt', label: 'menor que' },
  { op: 'lte', label: 'como mucho' },
]
