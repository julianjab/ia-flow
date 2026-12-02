/**
 * Cuándo vuelve una decisión que el runner no pudo ejecutar y qué dice (pulse-term T656): con el
 * runner caído (ENOTFOUND, 502) no vuelve al instante; vuelve con una lectura buena posterior al
 * fallo y pasado `RETRY_MIN_MS`, o a los `RETRY_MAX_MS` aunque siga caído, diciendo con qué falló.
 */
import { describe, expect, test } from 'bun:test'

import { RETRY_MAX_MS, RETRY_MIN_MS, retryDetail, retryDue } from '../src/daemon/pulse-sync.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import type { AskSpec } from '../src/pulse/asks.js'

const AT = 1_000_000
const snap = (at: number, down?: number): Snapshot => {
  const s = emptySnapshot('http://127.0.0.1:1')
  return { ...s, at, runner: { ...s.runner, ...(down !== undefined ? { down_since: down } : {}) } }
}

describe('una decisión que espera al runner', () => {
  test('no vuelve al instante, ni con el runner caído antes del rato largo', () => {
    expect(retryDue({ at: AT }, snap(AT + 1), AT + 1)).toBe(false)
    // una lectura buena, pero todavía dentro de RETRY_MIN_MS
    expect(retryDue({ at: AT }, snap(AT + 1_000), AT + RETRY_MIN_MS - 1)).toBe(false)
    // pasado el mínimo, con el runner caído
    expect(retryDue({ at: AT }, snap(AT + RETRY_MIN_MS, AT - 5), AT + RETRY_MIN_MS)).toBe(false)
    // pasado el mínimo, pero la lectura es de antes del fallo
    expect(retryDue({ at: AT }, snap(AT - 1), AT + RETRY_MIN_MS)).toBe(false)
  })

  test('vuelve cuando el runner contesta pasado el mínimo, o al rato largo aunque siga caído', () => {
    expect(retryDue({ at: AT }, snap(AT + RETRY_MIN_MS), AT + RETRY_MIN_MS)).toBe(true)
    expect(retryDue({ at: AT }, snap(AT - 1, AT - 5), AT + RETRY_MAX_MS)).toBe(true)
  })

  test('la pregunta que vuelve dice que el runner no contestó y con qué', () => {
    const spec = { detail: 'Checks: 14 de 14 ✓' } as AskSpec
    expect(retryDetail(spec, { ok: false, message: 'getaddrinfo ENOTFOUND\n runner' })).toBe(
      'La última vez el runner no contestó («getaddrinfo ENOTFOUND runner») y no se hizo nada: vuelve a decidir.\n\nChecks: 14 de 14 ✓',
    )
    expect(retryDetail({} as AskSpec, { ok: false, message: 'Bad Gateway', status: 502 })).toBe(
      'La última vez el runner contestó 502 («Bad Gateway») y no se hizo nada: vuelve a decidir.',
    )
  })
})
