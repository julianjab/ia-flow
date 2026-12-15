import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEvent, type Pipeline } from '@ia-flow/agent-engine'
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
        'ci-cancelled',
        'ci-done',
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

  it('el CI se espera en su columna: `ci-done` pasa a Tests sólo con `task.ci` del head actual en verde', async () => {
    const mounted = await mountRunner(loadRunnerConfig(instance()), {
      log: () => undefined,
      offline: true,
    })
    const selected = async (type: string, status: string, ci: string, extra = {}) =>
      (
        await mounted.engine.select(
          createEvent(
            type,
            { ...extra, item: { status, blocked: false }, task: { ci, pr: { number: 7 } } },
            { scope: { projectId: 'desarrollo', issue: 'acme/demo#7' } },
          ),
        )
      ).map((pipeline) => pipeline.id)
    try {
      // El CI ya terminó cuando la card llega a CI: el cambio de columna la pasa en el acto.
      expect(await selected('issue.status_changed', 'CI', 'success', { to: 'CI' })).toContain(
        'ci-done',
      )
      expect(await selected('issue.status_changed', 'CI', 'pending', { to: 'CI' })).not.toContain(
        'ci-done',
      )
      // Una suite que termina mientras la card espera.
      const completed = { action: 'completed', conclusion: 'success' }
      expect(await selected('check_suite', 'CI', 'success', completed)).toContain('ci-done')
      expect(await selected('workflow_run', 'CI', 'success', completed)).toContain('ci-done')
      // Push durante la espera: termina la suite del head viejo, pero `task.ci` es la del nuevo.
      expect(await selected('check_suite', 'CI', 'pending', completed)).not.toContain('ci-done')
      // Con el implementer todavía en Build, nada: su `done` pasa la card a CI y ahí se mira.
      expect(await selected('check_suite', 'Build', 'success', completed)).not.toContain('ci-done')
      // En rojo, `ci-done` no: lo toma `ci-red`.
      expect(await selected('check_suite', 'CI', 'failure', completed)).not.toContain('ci-done')
      // Cancelado: ni `ci-done` ni `ci-red`; lo toma `ci-cancelled`, sólo con la card en CI.
      expect(await selected('check_suite', 'CI', 'cancelled', completed)).toEqual(['ci-cancelled'])
      expect(await selected('issue.status_changed', 'CI', 'cancelled', { to: 'CI' })).toContain(
        'ci-cancelled',
      )
      expect(await selected('check_suite', 'CI', 'success', completed)).not.toContain(
        'ci-cancelled',
      )
      expect(await selected('check_suite', 'Build', 'cancelled', completed)).not.toContain(
        'ci-cancelled',
      )
      const ciCancelled = mounted.pipelines().find((pipeline) => pipeline.id === 'ci-cancelled')
      expect(ciCancelled?.maxRuns?.max).toBe(1)
      const resets = (type: string, ci: string, extra = {}) =>
        ciCancelled?.maxRuns?.resets(
          createEvent(type, { ...extra, task: { ci } }, { scope: { projectId: 'desarrollo' } }),
        )
      expect(resets('check_suite', 'cancelled')).toBe(false)
      expect(resets('check_suite', 'pending')).toBe(true)
      expect(resets('pull_request', 'cancelled', { action: 'synchronize' })).toBe(true)
      const ciDone = mounted.pipelines().find((pipeline) => pipeline.id === 'ci-done')
      expect(ciDone?.ifRunning).toBe('wait')
    } finally {
      mounted.stop()
    }
  })

  it('una card que vuelve de CI es una reentrada a Build, no una llegada; y `done` re-corre CI si ya estaba ahí', async () => {
    const mounted = await mountRunner(loadRunnerConfig(instance()), {
      log: () => undefined,
      offline: true,
    })
    const selected = async (type: string, payload: Record<string, unknown>) =>
      (
        await mounted.engine.select(
          createEvent(
            type,
            { item: { blocked: false }, ...payload },
            { scope: { projectId: 'desarrollo', issue: 'acme/demo#7' } },
          ),
        )
      ).map((pipeline) => pipeline.id)
    const to = (from: string) => ({ from, to: 'Build', item: { status: 'Build', blocked: false } })
    try {
      expect(await selected('issue.status_changed', to('CI'))).toEqual(['build-reentry'])
      expect(await selected('issue.status_changed', to('Tests'))).toEqual(['build-reentry'])
      expect(await selected('issue.status_changed', to('Refine'))).toEqual(['build-arrival'])
      expect(
        await selected('issue.unblocked', {
          eventType: 'issue.unblocked',
          item: { status: 'Build', blocked: false },
        }),
      ).toContain('build-reentry')
      // El tope de vueltas sólo cuenta las de Tests: CI → Build no gasta el cupo del review.
      const reentry = mounted.pipelines().find((pipeline) => pipeline.id === 'build-reentry')
      const count = (from: string) =>
        reentry?.maxRuns?.counts(
          createEvent('issue.status_changed', { from, sender: 'ia-flow[bot]' }, { scope: {} }),
        )
      expect(count('Tests')).toBe(true)
      expect(count('CI')).toBe(false)
      const implementer = readFileSync(join(TEMPLATE, 'agents/20-implementer.yaml'), 'utf8')
      expect(implementer).toMatch(
        /action: rerun_stage\n\s+when:\n\s+- \{ field: item.status, op: eq, value: CI \}/,
      )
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
