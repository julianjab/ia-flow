import { describe, expect, it } from 'bun:test'
import { parse } from 'yaml'
import { alignItems } from './alignItems.js'
import { patchYaml } from './patchYaml.js'

const RAW = `# llega a Build
id: build
on: ["issue.status_changed"]
when:
  - {field: item.status, op: eq, value: Build} # la columna
do:
  - agent: dev
    # el brief
    brief: 'Construí.'
`

describe('patchYaml', () => {
  it('gives the file back as it is when nothing changed', () => {
    const doc = parse(RAW)
    expect(patchYaml(RAW, doc, structuredClone(doc))).toBe(RAW)
  })

  it('changes only what changed and keeps the comments and the style of the rest', () => {
    const before = parse(RAW)
    const after = structuredClone(before)
    after.do[0].brief = 'Construí y probá.'
    after.firstMatch = true
    const out = patchYaml(RAW, before, after)
    expect(parse(out)).toEqual(after)
    expect(out).toContain('# llega a Build')
    expect(out).toContain('{field: item.status, op: eq, value: Build} # la columna')
    expect(out).toContain('on: ["issue.status_changed"]')
    expect(out).toContain('# el brief')
  })

  it('removes what is gone and replaces a list that changed its length', () => {
    const before = parse(RAW)
    const after = { ...structuredClone(before), when: [] }
    delete after.do[0].brief
    const out = patchYaml(RAW, before, after)
    expect(parse(out)).toEqual(after)
    expect(out).toContain('# llega a Build')
  })

  it('keeps the text of a value read with a variable when it did not change', () => {
    const raw = 'id: dev\nprompt: ${PROMPT}\nmodel: a\n'
    const before = { id: 'dev', prompt: 'Hola', model: 'a' }
    const out = patchYaml(raw, before, { ...before, model: 'b' })
    expect(out).toBe('id: dev\nprompt: ${PROMPT}\nmodel: b\n')
  })

  it('writes it again when the file is not a single document it can read', () => {
    expect(parse(patchYaml('id: [', { id: 'a' }, { id: 'b' }))).toEqual({ id: 'b' })
  })
})

/** Las líneas de `a` que no están igual en `b`, y las de `b` que no estaban en `a`. */
const changedLines = (a: string, b: string) =>
  alignItems(a.split('\n'), b.split('\n')).reduce(
    (count, step) =>
      count +
      (step.kind === 'insert'
        ? step.after.length
        : step.kind === 'keep'
          ? 0
          : step.kind === 'change'
            ? 2
            : 1),
    0,
  )

const LONG = `id: dev
# el prompt
prompt: |
  Una línea larga que pasa de largo las ochenta columnas y que yaml re-envolvería si re-escribiera el documento entero.
  Otra línea larga igual de ancha, con \`código\` y comillas 'simples' que tampoco se tienen que re-envolver nunca.
  La tercera.
whenText: >-
  Un criterio escrito a mano en líneas de casi cien columnas, como los escribe una persona en su editor,
  que \`yaml\` re-envuelve a ochenta si re-escribe el documento entero en vez de empalmar lo que cambió.
model: a # el modelo
when:
  - { field: item.status, op: eq, value: Build } # la columna
  - { field: item.type, op: neq, value: functional }
do:
  - agent: dev
    brief: 'Construí.'
  - agent: qa
`

describe('patchYaml splices only the edited text', () => {
  const before = parse(LONG)

  it('changes one line of a long block without re-wrapping the rest', () => {
    const after = structuredClone(before)
    after.prompt = after.prompt.replace('La tercera.', 'La tercera, editada.')
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(changedLines(LONG, out)).toBe(2)
    expect(out).toContain('  Una línea larga que pasa de largo las ochenta columnas y que yaml')
  })

  it('adds one condition as one line, in the style of its neighbours', () => {
    const after = structuredClone(before)
    after.when.splice(1, 0, { field: 'item.labels', op: 'notContains', value: 'wip' })
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(changedLines(LONG, out)).toBe(1)
    expect(out).toContain('  - { field: item.labels, op: notContains, value: wip }\n')
    expect(out).toContain('# la columna')
  })

  it('removes a condition as its line, and keeps the others where they were', () => {
    const after = structuredClone(before)
    after.when.splice(0, 1)
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(changedLines(LONG, out)).toBe(1)
  })

  it('rewrites only the item of a flow map that changed', () => {
    const after = structuredClone(before)
    after.when[1].value = 'technical'
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(changedLines(LONG, out)).toBe(2)
    expect(out).toContain('  - { field: item.type, op: neq, value: technical }\n')
  })

  it('adds a key after the last one of its map and removes a key with its line', () => {
    const after = structuredClone(before)
    after.do[1].brief = 'Probá.'
    delete after.model
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(changedLines(LONG, out)).toBe(2)
    expect(out).toEndWith('  - agent: qa\n    brief: Probá.\n')
  })

  it('keeps the quotes of a scalar and its tail comment', () => {
    const after = { ...structuredClone(before), model: 'b' }
    after.do[0].brief = 'Construí y probá.'
    const out = patchYaml(LONG, before, after)
    expect(out).toContain('model: b # el modelo\n')
    expect(out).toContain("    brief: 'Construí y probá.'\n")
    expect(changedLines(LONG, out)).toBe(4)
  })

  it('rewrites the whole item when its first key goes away', () => {
    const after = structuredClone(before)
    after.do[0] = { brief: 'Construí.' }
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(out).toContain('# el prompt')
  })

  it('adds a key to a file without a newline at the end', () => {
    const raw = 'id: dev\nmodel: a'
    const out = patchYaml(raw, { id: 'dev', model: 'a' }, { id: 'dev', model: 'a', provider: 'p' })
    expect(out).toBe('id: dev\nmodel: a\nprovider: p\n')
  })
})

describe('patchYaml writes what is new like its neighbours', () => {
  it('writes the rows of a new list in flow when the file writes them so', () => {
    const before = parse(LONG)
    const after = structuredClone(before)
    after.do[1].when = [{ field: 'repo', op: 'eq', value: 'web' }]
    const out = patchYaml(LONG, before, after)
    expect(parse(out)).toEqual(after)
    expect(out).toEndWith('  - agent: qa\n    when:\n      - { field: repo, op: eq, value: web }\n')
  })
})
