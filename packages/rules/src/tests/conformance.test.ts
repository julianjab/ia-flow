import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Condition, type ConditionRow } from '../Condition.js'
import { type ConditionCatalog, resolveRefs } from '../ConditionCatalog.js'

interface Case {
  name: string
  when: ConditionRow[]
  payload?: unknown
  expected?: boolean
  error?: 'unknown_ref' | 'cycle' | 'invalid'
}

const suite = JSON.parse(
  readFileSync(new URL('../../conformance/conditions.json', import.meta.url), 'utf8'),
) as { catalog: ConditionCatalog; cases: Case[] }

/** Cómo dice este evaluador cada código de error de la suite. */
const ERRORS = {
  unknown_ref: /no existe/,
  cycle: /ciclo/,
  invalid: /condition/,
}

const evaluate = (when: ConditionRow[], payload: unknown) =>
  Condition.evaluateAll(Condition.fromRows(resolveRefs(when, suite.catalog)), payload)

describe('conformidad de condiciones (conformance/conditions.json)', () => {
  for (const c of suite.cases) {
    it(c.name, () => {
      if (c.error) {
        expect(() => evaluate(c.when, c.payload)).toThrow(ERRORS[c.error])
      } else {
        expect(evaluate(c.when, c.payload)).toBe(c.expected)
      }
    })
  }
})
