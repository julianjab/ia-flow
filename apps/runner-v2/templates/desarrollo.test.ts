import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Pipeline } from '@ia-flow/agent-engine'
import { mountRunner } from '../src/boot.js'
import { loadRunnerConfig } from '../src/config/RunnerConfig.js'

const TEMPLATE = join(import.meta.dir, 'desarrollo')

/** En el tmp del sistema: las actions de la plantilla resuelven el contrato del runner por los
 *  módulos virtuales. */
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

/** Lo que hace quien usa la plantilla: la copia y le suma sus repos y a quién pedirle la review. */
function instance(): string {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'template-'))
  const project = join(dir, 'projects', 'desarrollo')
  cpSync(TEMPLATE, project, { recursive: true })
  const file = join(project, 'project.yaml')
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('  # reviewers: [ <login> ]', '  reviewers: [ someone ]'),
  )
  mkdirSync(join(project, 'repos'), { recursive: true })
  writeFileSync(
    join(project, 'repos', 'demo.yaml'),
    'name: demo\ngithubOwner: acme\ngithubRepo: demo\n',
  )
  writeFileSync(
    join(dir, 'runner.yaml'),
    [
      'providers:',
      '  anthropic-api:',
      '    baseUrl: http://127.0.0.1:1',
      'retrospective:',
      '  enabled: false',
      'sources:',
      '  projects:',
      '    desarrollo: ./projects/desarrollo/project.yaml',
      '',
    ].join('\n'),
  )
  return dir
}

describe('la plantilla desarrollo', () => {
  it('copiada con sus repos y reviewers, carga y arma el flujo refine → build → review', async () => {
    const mounted = await mountRunner(loadRunnerConfig(instance()), {
      log: () => undefined,
      offline: true,
    })
    try {
      expect(mounted.projects.map((project) => project.id)).toEqual(['desarrollo'])
      expect(
        mounted
          .pipelines()
          .map((pipeline) => pipeline.id)
          .sort(),
      ).toEqual([
        'answered',
        'build-arrival',
        'build-reentry',
        'ci-red',
        'comment',
        'pr-changes-requested',
        'refine',
        'review',
      ])
      const review = mounted.pipelines().find((pipeline) => pipeline.id === 'review')
      const exits = mounted.routesOf(review as Pipeline, 'reviewer').exits.map((exit) => exit.name)
      expect(exits).toEqual(expect.arrayContaining(['approved', 'back_to_build']))
    } finally {
      mounted.stop()
    }
  })

  it('sin vars.reviewers no carga: la instancia tiene que decir a quién pedirle la review', async () => {
    const dir = instance()
    const file = join(dir, 'projects', 'desarrollo', 'project.yaml')
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('  reviewers: [ someone ]', '  # reviewers: [ <login> ]'),
    )
    await expect(
      mountRunner(loadRunnerConfig(dir), { log: () => undefined, offline: true }),
    ).rejects.toThrow(/reviewers/)
  })

  it('no trae nada de una organización ni de un deploy', () => {
    const files = [
      'project.yaml',
      'agents/10-refiner.yaml',
      'agents/20-implementer.yaml',
      'agents/30-reviewer.yaml',
    ]
    for (const file of files) {
      const text = readFileSync(join(TEMPLATE, file), 'utf8')
      expect(text).not.toMatch(/julianjab|la ?haus|\broutes:/i)
    }
  })
})
