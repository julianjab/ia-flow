import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Action, BoundAction } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig, type RunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import {
  APP_INTAKE_TYPES,
  checkAppIntake,
  intakeWarning,
  missingIntakeTypes,
} from './intakeCoverage.js'

const ALL = [...APP_INTAKE_TYPES]
const WITHOUT_PROJECTS = ALL.filter((type) => type !== 'github.projects_v2_item')

describe('missingIntakeTypes', () => {
  it('a complete intake misses nothing', () => {
    expect(missingIntakeTypes([{ on: ALL, actions: ['resolve_task'] }])).toEqual([])
  })

  it('names only projects_v2_item when that is the one missing', () => {
    const missing = missingIntakeTypes([{ on: WITHOUT_PROJECTS, actions: ['resolve_task'] }])
    expect(missing).toEqual(['github.projects_v2_item'])
    expect(intakeWarning(missing)).toContain('github.projects_v2_item')
    expect(intakeWarning(missing)).not.toContain('github.issue_comment')
  })

  it('joins the on: of every pipeline with resolve_task (intake + intake-unblock)', () => {
    const missing = missingIntakeTypes([
      { on: WITHOUT_PROJECTS, actions: ['resolve_task'] },
      { on: ['github.projects_v2_item'], actions: ['resolve_task'] },
    ])
    expect(missing).toEqual([])
  })

  it('ignores what a pipeline without resolve_task listens to', () => {
    const missing = missingIntakeTypes([
      { on: WITHOUT_PROJECTS, actions: ['resolve_task'] },
      { on: ['github.projects_v2_item'], actions: ['post_comment'] },
    ])
    expect(missing).toEqual(['github.projects_v2_item'])
  })

  it('without any resolve_task, every type is missing', () => {
    expect(missingIntakeTypes([{ on: ALL, actions: ['other'] }])).toEqual(ALL)
    expect(intakeWarning(ALL)).toContain(ALL.join(', '))
  })

  it('a complete intake has no warning', () => {
    expect(intakeWarning([])).toBeUndefined()
  })
})

describe('checkAppIntake', () => {
  class Intake extends Action {
    readonly description = 'el intake'
    readonly input = z.strictObject({ flag: z.boolean().optional() })
    execute() {
      return undefined
    }
  }
  // Un `action: resolve_task` con `with` fijo es un BoundAction con el id de su action.
  const intake = new BoundAction(new Intake({ id: 'resolve_task' }), { flag: true })

  it('reads the resolve_task step of a built pipeline', () => {
    expect(checkAppIntake({ app: {} as never }, () => [{ on: ALL, do: [intake] }])).toEqual([])
    expect(checkAppIntake({ app: {} as never }, () => [{ on: ALL, do: [] }])).toHaveLength(1)
  })

  it('without app: does not even read the pipelines', () => {
    expect(
      checkAppIntake({}, () => {
        throw new Error('no debería leerlas')
      }),
    ).toEqual([])
  })
})

/** En el tmp del sistema: un runner.yaml con (o sin) la App y el intake dado. */
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

function config(on: string[] | undefined, app = true): RunnerConfig {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'intake-'))
  const intake = on
    ? [
        'sources:',
        '  pipelines:',
        '    - id: intake',
        `      on: [ ${on.join(', ')} ]`,
        '      do:',
        '        - action: resolve_task',
      ]
    : []
  writeFileSync(
    join(dir, 'runner.yaml'),
    [
      'providers:',
      '  anthropic-api:',
      '    baseUrl: http://127.0.0.1:1',
      'retrospective:',
      '  enabled: false',
      ...(app ? ['app:', '  templates: [desarrollo]'] : []),
      ...intake,
      '',
    ].join('\n'),
  )
  return loadRunnerConfig(dir)
}

const noGithub = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch

async function warningsOf(cfg: RunnerConfig): Promise<string[]> {
  const app = openAppStore(':memory:')
  const mounted = await mountRunner(cfg, {
    log: () => undefined,
    testing: { githubFetch: noGithub, storeDriver: memoryDriver },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  try {
    return mounted.warnings.filter((line) => line.includes('la App'))
  } finally {
    mounted.stop()
    app.close()
  }
}

describe('mountRunner with app:', () => {
  it('a complete intake mounts without warning', async () => {
    expect(await warningsOf(config(ALL))).toEqual([])
  })

  it('an intake without github.projects_v2_item warns naming it', async () => {
    const warnings = await warningsOf(config(WITHOUT_PROJECTS))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('no recibe github.projects_v2_item:')
  })

  it('without resolve_task in sources.pipelines, warns with every type', async () => {
    const warnings = await warningsOf(config(undefined))
    expect(warnings).toEqual([intakeWarning(ALL) as string])
  })

  it('without app: there is no check', async () => {
    const cfg = config(WITHOUT_PROJECTS, false)
    expect(await warningsOf(cfg)).toEqual([])
  })
})
