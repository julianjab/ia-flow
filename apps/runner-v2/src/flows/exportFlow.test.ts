import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { parse } from 'yaml'
import { exportFiles } from './exportFlow.js'
import type { Definitions } from './loadDefinitions.js'

// Como lo escribió una persona: comentarios, comillas y `to` en lista.
const DEV = `# el que construye
id: dev
provider: anthropic-api
prompt: 'Construí.' # corto
routes:
  done:
    to: [{action: update_issue, with: {status: Review}}]
`
const BUILD = `id: build
on: ["issue.status_changed"]
# la columna
when: [{field: item.status, op: eq, value: Build}]
do:
  - agent: dev
`
const FILES: Record<string, string> = {
  '/cfg/agents/dev.yaml': DEV,
  '/cfg/pipelines/build.yaml': BUILD,
}
const raw = (path: string) => {
  const text = FILES[path]
  if (text === undefined) throw new Error(`${path}: no existe`)
  return text
}

const dev = parse(DEV) as AgentDoc
const build = parse(BUILD) as PipelineDoc
const base: Definitions = {
  agents: [{ path: '/cfg/agents/dev.yaml', doc: dev }],
  pipelines: [{ path: '/cfg/pipelines/build.yaml', doc: build }],
}
/** Lo compilado: `to` sin la lista, que significa lo mismo. */
const compiledDev: AgentDoc = {
  ...dev,
  routes: { done: { to: { action: 'update_issue', with: { status: 'Review' } } } },
}

const contentOf = (files: { path: string; content: string }[], path: string) =>
  files.find((file) => file.path === path)?.content

describe('exportFiles', () => {
  it('gives back byte by byte what means the same as the file it was read from', () => {
    const files = exportFiles(
      {
        agents: [{ ...base.agents[0], doc: compiledDev }],
        pipelines: base.pipelines,
      } as Definitions,
      [],
      '/cfg',
      raw,
      base,
    )
    expect(contentOf(files, 'agents/dev.yaml')).toBe(DEV)
    expect(contentOf(files, 'pipelines/build.yaml')).toBe(BUILD)
  })

  it('touches only what changed in an edited card and keeps its comments', () => {
    const edited: PipelineDoc = { ...build, do: [{ agent: 'dev', brief: 'Probá.' }] }
    const files = exportFiles(
      { agents: base.agents, pipelines: [{ path: '/cfg/pipelines/build.yaml', doc: edited }] },
      [],
      '/cfg',
      raw,
      base,
    )
    const out = contentOf(files, 'pipelines/build.yaml') ?? ''
    expect(parse(out)).toEqual(edited)
    expect(out).toContain('# la columna')
    expect(out).toContain('when: [{field: item.status, op: eq, value: Build}]')
    expect(contentOf(files, 'agents/dev.yaml')).toBe(DEV)
  })

  it('writes in YAML what is new or has no file of its own', () => {
    const fresh: PipelineDoc = { id: 'build-ci', on: ['ci.completed'], do: [{ agent: 'dev' }] }
    const inline = { path: '/cfg/runner.yaml: pipelines[0]', doc: build }
    const files = exportFiles(
      { agents: [], pipelines: [{ path: '/cfg/pipelines/build-ci.yaml', doc: fresh }, inline] },
      [],
      '/cfg',
      raw,
      { agents: [], pipelines: [inline] },
    )
    expect(parse(contentOf(files, 'pipelines/build-ci.yaml') ?? '')).toEqual(fresh)
    expect(parse(contentOf(files, 'runner.yaml: pipelines[0]') ?? '')).toEqual(build)
  })

  it('writes the when that means the same as it was, so only the edited line changes', () => {
    const text = `id: refine
on: [ issue.created ]
when:
  - { field: item.type, op: neq, value: functional }
  - { field: item.blocked, op: neq, value: true, logic: or }
  - { field: item.status, op: eq, value: Refine }
do:
  - agent: dev
    brief: Refiná.
`
    const read = parse(text) as PipelineDoc
    const compiled: PipelineDoc = {
      ...read,
      when: [
        { field: 'item.status', op: 'eq', value: 'Refine' },
        {
          any: [
            { field: 'item.type', op: 'neq', value: 'functional' },
            { field: 'item.blocked', op: 'neq', value: true },
          ],
        },
      ],
      do: [{ agent: 'dev', brief: 'Refiná y avisá.' }],
    }
    const path = '/cfg/pipelines/refine.yaml'
    const files = exportFiles(
      { agents: [], pipelines: [{ path, doc: compiled }] },
      [],
      '/cfg',
      () => text,
      { agents: [], pipelines: [{ path, doc: read }] },
    )
    expect(contentOf(files, 'pipelines/refine.yaml')).toBe(
      text.replace('Refiná.', 'Refiná y avisá.'),
    )
  })
})
