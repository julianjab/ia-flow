import { describe, expect, it } from 'bun:test'
import { parse } from 'yaml'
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
