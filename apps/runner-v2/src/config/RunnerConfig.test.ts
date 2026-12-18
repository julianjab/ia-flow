import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import {
  EventCatalog,
  resolveConditionRefs,
  SourceBuilder,
} from '@ia-flow/agent-engine-definitions'
import {
  loadRunnerConfig,
  ProjectFileSchema,
  type RunnerConfig,
  runnerPathOf,
} from './RunnerConfig.js'

/** Una config mínima en el tmp del sistema: un proyecto inline con `project`. */
function config(project: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
  writeFileSync(
    join(dir, 'runner.yaml'),
    `sources:\n  projects:\n    p:\n      board: https://github.com/orgs/o/projects/1\n${project}`,
  )
  return dir
}

describe('project.yaml board', () => {
  const withBoard = (url: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), `sources:\n  projects:\n    p:\n      board: ${url}\n`)
    return dir
  }

  it('takes the board of an org', () => {
    const board = loadRunnerConfig(withBoard('https://github.com/orgs/o/projects/1')).projects[0]
      ?.board
    expect(board).toEqual({ owner: 'o', number: 1, ownerKind: 'orgs' })
  })

  it('takes the board of a personal account', () => {
    const board = loadRunnerConfig(withBoard('https://github.com/users/julianjab/projects/2'))
      .projects[0]?.board
    expect(board).toEqual({ owner: 'julianjab', number: 2, ownerKind: 'users' })
  })

  it('rejects a url that is not a Project v2', () => {
    expect(() => loadRunnerConfig(withBoard('https://github.com/julianjab/ia-flow'))).toThrow()
  })
})

describe('project.yaml when', () => {
  it('without when, every card of the board is the project', () => {
    expect(loadRunnerConfig(config('')).projects[0]?.when).toEqual([])
  })

  it('takes rows over the card (item.*)', () => {
    const cfg = loadRunnerConfig(
      config('      when:\n        - { field: item.labels, op: notContains, value: blocked }\n'),
    )
    expect(cfg.projects[0]?.when).toEqual([
      { field: 'item.labels', op: 'notContains', value: 'blocked' },
    ])
  })

  it('rejects a field outside the card: the inbox could not evaluate it', () => {
    expect(() =>
      loadRunnerConfig(config('      when:\n        - { field: task.branch, op: exists }\n')),
    ).toThrow(/sólo mira la card/)
  })

  it('label is not a project key any more', () => {
    expect(() => loadRunnerConfig(config('      label: blocked\n'))).toThrow(/inválido/)
  })
})

describe('project.yaml stacking', () => {
  it('sin stacking, un blocker frena hasta cerrarse', () => {
    expect(loadRunnerConfig(config('')).projects[0]?.stacking).toBeUndefined()
  })

  it('toma el label de las tasks que avanzan sobre prerrequisitos construidos', () => {
    const cfg = loadRunnerConfig(config('      stacking: { label: epic-early }\n'))
    expect(cfg.projects[0]?.stacking).toEqual({ label: 'epic-early' })
  })

  it('rechaza un stacking sin label', () => {
    expect(() => loadRunnerConfig(config('      stacking: {}\n'))).toThrow()
  })
})

describe('which runner.yaml', () => {
  it('a folder means its runner.yaml; a file is used as is', () => {
    const dir = config('')
    expect(runnerPathOf(dir)).toBe(join(dir, 'runner.yaml'))
    expect(runnerPathOf(join(dir, 'runner.yaml'))).toBe(join(dir, 'runner.yaml'))
  })

  it('a runner.local.yaml next to the real one: its relative paths are the same folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-local-'))
    mkdirSync(join(dir, 'projects', 'p'), { recursive: true })
    const project = 'board: https://github.com/orgs/o/projects/1\n'
    writeFileSync(join(dir, 'projects', 'p', 'project.yaml'), project)
    writeFileSync(join(dir, 'projects', 'p', 'project.local.yaml'), `${project}branchPrefix: x/\n`)
    writeFileSync(
      join(dir, 'runner.yaml'),
      'sources:\n  projects:\n    p: ./projects/p/project.yaml\n',
    )
    writeFileSync(
      join(dir, 'runner.local.yaml'),
      'sources:\n  projects:\n    p: ./projects/p/project.local.yaml\n',
    )
    const local = loadRunnerConfig(join(dir, 'runner.local.yaml'))
    expect(local.runnerPath).toBe(join(dir, 'runner.local.yaml'))
    expect(local.dir).toBe(dir)
    expect(local.projects[0]?.branchPrefix).toBe('x/')
    expect(loadRunnerConfig(dir).projects[0]?.branchPrefix).toBeUndefined()
  })
})

describe('capabilities', () => {
  it('without sources.capabilities, the runner fulfils all of them with its own agents', () => {
    const spec = loadRunnerConfig(config('')).source.spec()
    expect(spec.source).toMatchObject({
      capabilities: {
        assistant: { agent: 'assistant' },
        whenText: { agent: 'text-classifier' },
        fileFocus: { agent: 'file-focus' },
        branchName: { agent: 'branch-namer' },
      },
    })
    const ids = [spec.agents].flat().map((doc) => (doc as { id?: string }).id)
    expect(ids).toEqual([
      'assistant',
      'text-classifier',
      'file-focus',
      'branch-namer',
      'retrospective',
    ])
  })

  it('the assistant agents come out of their capabilities, without what only the web reads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-caps-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      [
        'sources:',
        '  capabilities:',
        '    assistant.costs: { agent: my-costs, label: Costos }',
        '    assistant: { agent: my-assistant }',
        '',
      ].join('\n'),
    )
    const cfg = loadRunnerConfig(dir)
    const capabilities = (cfg.source.spec().source as { capabilities: Record<string, unknown> })
      .capabilities
    // El paso que cumple la capacidad no recibe `label` ni `description`.
    expect(capabilities.assistant).toEqual({ agent: 'my-assistant' })
    expect(capabilities['assistant.costs']).toEqual({ agent: 'my-costs' })
    // El de siempre primero; uno que se pisa sin `label` conserva el del runner.
    expect(cfg.assistantAgents()).toEqual([
      { id: 'assistant', label: 'Operación', description: 'Qué pasó, por qué y qué hacer' },
      { id: 'assistant.costs', label: 'Costos' },
    ])
  })

  it('a capability the config declares wins over the default', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-caps-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      'sources:\n  capabilities:\n    whenText: { agent: my-classifier }\n',
    )
    const spec = loadRunnerConfig(dir).source.spec()
    expect(spec.source).toMatchObject({
      capabilities: { whenText: { agent: 'my-classifier' }, assistant: { agent: 'assistant' } },
    })
  })
})

describe('retrospective', () => {
  const pipelinesOf = (spec: ReturnType<RunnerConfig['source']['spec']>) =>
    [spec.pipelines ?? []].flat() as Array<{ id: string; on: string[]; do: unknown[] }>
  const agentOf = (spec: ReturnType<RunnerConfig['source']['spec']>) =>
    ([spec.agents].flat() as Array<{ id?: string; actions?: unknown[] }>).find(
      (doc) => doc.id === 'retrospective',
    )

  it('comes on: a global pipeline on a merged PR, its agent proposing to ia-flow', () => {
    const spec = loadRunnerConfig(config('')).source.spec()
    expect(pipelinesOf(spec)).toEqual([
      expect.objectContaining({
        id: 'retrospective',
        on: ['pull_request'],
        when: [
          { field: 'action', op: 'eq', value: 'closed' },
          { field: 'pr.merged', op: 'eq', value: true },
        ],
        do: [{ agent: 'retrospective' }],
      }),
    ])
    expect(agentOf(spec)?.actions).toEqual([
      'assistant',
      { action: 'propose_improvement', options: { engine: 'julianjab/ia-flow' } },
    ])
  })

  it('takes the repos of each target and keeps the pipelines of the config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-retro-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      [
        'retrospective:',
        '  repos: { engine: o/engine, config: o/deploy }',
        'sources:',
        '  pipelines:',
        '    - { id: intake, on: [github.issues], do: [{ action: resolve_task }] }',
        '',
      ].join('\n'),
    )
    const spec = loadRunnerConfig(dir).source.spec()
    expect(pipelinesOf(spec).map((pipeline) => pipeline.id)).toEqual(['intake', 'retrospective'])
    expect(agentOf(spec)?.actions).toContainEqual({
      action: 'propose_improvement',
      options: { engine: 'o/engine', config: 'o/deploy' },
    })
  })

  it('a deploy turns it off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-retro-'))
    writeFileSync(join(dir, 'runner.yaml'), 'retrospective: { enabled: false }\n')
    const spec = loadRunnerConfig(dir).source.spec()
    expect(pipelinesOf(spec)).toEqual([])
    expect(agentOf(spec)).toBeUndefined()
  })

  it('rejects a repo that is not owner/repo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-retro-'))
    writeFileSync(join(dir, 'runner.yaml'), 'retrospective: { repos: { config: deploy } }\n')
    expect(() => loadRunnerConfig(dir)).toThrow(/owner\/repo/)
  })
})

describe('runner.yaml systemPrompts', () => {
  function withPrompts(prompts: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), prompts)
    return dir
  }

  it('is the catalog the engine resolves by id', () => {
    const cfg = loadRunnerConfig(
      withPrompts('systemPrompts:\n  - { id: reglas, text: Reglas de la casa. }\n'),
    )
    expect(cfg.systemPrompts.resolve('reglas')).toBe('Reglas de la casa.')
    expect(cfg.systemPrompts.resolve('nope')).toBeUndefined()
  })

  it('rejects two prompts with the same id', () => {
    expect(() =>
      loadRunnerConfig(
        withPrompts('systemPrompts:\n  - { id: a, text: x }\n  - { id: a, text: y }\n'),
      ),
    ).toThrow(/mismo id/)
  })
})

describe('project.yaml board: { kind: issues }', () => {
  const withIssuesBoard = (board: string, repos: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      `sources:\n  projects:\n    p:\n      board:\n${board}      repos:\n${repos}`,
    )
    return dir
  }
  const repo = '        - { name: ia-flow, githubOwner: julianjab, githubRepo: ia-flow }\n'
  const columns = '        kind: issues\n        statuses: [Todo, Build, Done]\n'

  it('takes the issues of the catalog repos as the board, owned by the first repo', () => {
    const project = loadRunnerConfig(withIssuesBoard(columns, repo)).projects[0]
    expect(project?.boardKind).toBe('issues')
    expect(project?.board).toEqual({ owner: 'julianjab', number: 0 })
    expect(project?.issuesBoard).toEqual({ statuses: ['Todo', 'Build', 'Done'] })
  })

  it('takes the declared columns and the label prefix', () => {
    const board =
      '        kind: issues\n        statuses: [Todo, Build, Done]\n        statusPrefix: "estado:"\n'
    const project = loadRunnerConfig(withIssuesBoard(board, repo)).projects[0]
    expect(project?.issuesBoard).toEqual({
      statuses: ['Todo', 'Build', 'Done'],
      statusPrefix: 'estado:',
    })
  })

  it('a Project v2 url stays a Project v2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      'sources:\n  projects:\n    p:\n      board: https://github.com/orgs/o/projects/1\n',
    )
    const project = loadRunnerConfig(dir).projects[0]
    expect(project?.boardKind).toBe('projects-v2')
    expect(project?.issuesBoard).toBeUndefined()
  })

  it('keeps the prompt of a catalog repo: its notes for the agents of its tasks', () => {
    const notes =
      '        - name: ia-flow\n          githubOwner: julianjab\n          githubRepo: ia-flow\n          prompt: |\n            Corré `bun run check`.\n'
    const project = loadRunnerConfig(withIssuesBoard(columns, notes)).projects[0]
    expect(project?.repos[0]?.prompt).toBe('Corré `bun run check`.\n')
  })

  it('needs a repo to read the issues of', () => {
    expect(() => loadRunnerConfig(withIssuesBoard(columns, '        []\n'))).toThrow(
      /necesita algún repo/,
    )
  })

  it('needs the GitHub owner and repo of every catalog repo', () => {
    expect(() =>
      loadRunnerConfig(withIssuesBoard(columns, '        - { name: ia-flow }\n')),
    ).toThrow(/necesita githubOwner y githubRepo en cada repo \(falta en "ia-flow"\)/)
  })

  it('needs the declared columns: a label cannot say how a column is capitalized', () => {
    // En un project.yaml aparte (lo habitual) el error dice qué falta; inline, la unión
    // string | proyecto de runner.yaml lo reduce a "Invalid input".
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), 'sources:\n  projects:\n    p: ./project.yaml\n')
    writeFileSync(
      join(dir, 'project.yaml'),
      'board:\n  kind: issues\nrepos:\n  - { name: ia-flow, githubOwner: julianjab, githubRepo: ia-flow }\n',
    )
    expect(() => loadRunnerConfig(dir)).toThrow(/statuses/)
  })

  it('rejects a board kind it does not know', () => {
    expect(() => loadRunnerConfig(withIssuesBoard('        kind: trello\n', repo))).toThrow()
  })
})

describe('project.yaml board: { kind: issue-status }', () => {
  const withBoard = (board: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), 'sources:\n  projects:\n    p: ./project.yaml\n')
    writeFileSync(
      join(dir, 'project.yaml'),
      `board:\n  kind: issue-status\n${board}repos:\n  - { name: ia-flow, githubOwner: acme, githubRepo: app }\n`,
    )
    return dir
  }
  const columns = '  statuses: [Todo, Refine, Build, Review, Done]\n'
  const map =
    '  statusMap:\n    Todo: Todo\n    Refine: In progress\n    Build: In progress\n    Review: In review\n    Done: Done\n'

  it('takes the columns and the native Status of each, columns sharing a Status included', () => {
    const project = loadRunnerConfig(withBoard(columns + map)).projects[0]
    expect(project?.boardKind).toBe('issue-status')
    expect(project?.board).toEqual({ owner: 'acme', number: 0 })
    expect(project?.issuesBoard).toEqual({
      statuses: ['Todo', 'Refine', 'Build', 'Review', 'Done'],
      statusMap: {
        Todo: 'Todo',
        Refine: 'In progress',
        Build: 'In progress',
        Review: 'In review',
        Done: 'Done',
      },
    })
  })

  it('needs the native Status of every column', () => {
    const partial = '  statusMap:\n    Todo: Todo\n    Refine: In progress\n'
    expect(() => loadRunnerConfig(withBoard(columns + partial))).toThrow(
      /la columna "Build" no tiene Status nativo/,
    )
  })

  it('rejects a Status GitHub does not have', () => {
    const wrong = map.replace('Review: In review', 'Review: QA')
    expect(() => loadRunnerConfig(withBoard(columns + wrong))).toThrow(/statusMap\.Review/)
  })

  it('rejects a mapped column that is not one of the statuses', () => {
    expect(() => loadRunnerConfig(withBoard(`${columns + map}    Archive: Done\n`))).toThrow(
      /"Archive" no es una columna de statuses/,
    )
  })

  it('needs the map: without it, it is not an issue-status board', () => {
    expect(() => loadRunnerConfig(withBoard(columns))).toThrow(/statusMap/)
  })
})

describe('app.sharedRunnerUrl (B7b)', () => {
  const withApp = (lines: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      ['app:', '  templates: [desarrollo]', ...lines.map((line) => `  ${line}`), ''].join('\n'),
    )
    return dir
  }

  it('an own runner names the shared one that issues its token', () => {
    const cfg = loadRunnerConfig(
      withApp(['ownInstallation: 42', 'sharedRunnerUrl: https://shared.example.test']),
    )
    expect(cfg.app).toMatchObject({
      ownInstallation: 42,
      sharedRunnerUrl: 'https://shared.example.test',
    })
  })

  it('without ownInstallation it is rejected: it only makes sense on an own runner', () => {
    expect(() =>
      loadRunnerConfig(withApp(['sharedRunnerUrl: https://shared.example.test'])),
    ).toThrow(/ownInstallation/)
  })
})

describe('project.yaml conditions', () => {
  it('sus pipelines usan con ref las condiciones con nombre del proyecto', () => {
    const dir = config('      conditions: ./conditions\n      pipelines: ./pipelines\n')
    mkdirSync(join(dir, 'conditions'))
    mkdirSync(join(dir, 'pipelines'))
    writeFileSync(
      join(dir, 'conditions', 'task.yaml'),
      'conditions:\n  epic: { field: item.type, op: eq, value: functional }\n',
    )
    writeFileSync(
      join(dir, 'pipelines', 'p.yaml'),
      'id: p\non: [x]\nwhen: [ { not: { ref: epic } } ]\ndo: [ { function: noop } ]\n',
    )
    const project = loadRunnerConfig(dir).projects[0]
    const docs = new YamlDefinitionSource({ id: 'p', ...project?.source }).read()

    expect(docs.conditions?.map(({ doc }) => Object.keys(doc.conditions))).toEqual([['epic']])
    expect(resolveConditionRefs(docs).pipelines[0]?.doc.when).toEqual([
      { not: { field: 'item.type', op: 'eq', value: 'functional' } },
    ])
  })

  it('el when del proyecto todavía no resuelve ref: rompe la carga', () => {
    const parsed = ProjectFileSchema.safeParse({
      board: 'https://github.com/orgs/o/projects/1',
      when: [{ ref: 'epic' }],
    })

    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      expect.stringMatching(/sin ref/),
    ])
    expect(() => loadRunnerConfig(config('      when:\n        - { ref: epic }\n'))).toThrow(
      /inválido/,
    )
  })
})

describe('project.yaml policies', () => {
  it('sus pipelines nombran en policy las políticas con nombre del proyecto', () => {
    const dir = config('      policies: ./policies\n      pipelines: ./pipelines\n')
    mkdirSync(join(dir, 'policies'))
    mkdirSync(join(dir, 'pipelines'))
    writeFileSync(
      join(dir, 'policies', 'lanes.yaml'),
      'policies:\n  lane: { ifRunning: interrupt, ifQueued: replace, maxRuns: { max: 3 } }\n',
    )
    writeFileSync(
      join(dir, 'pipelines', 'p.yaml'),
      'id: p\non: [x]\npolicy: lane\ndo: [ { function: noop } ]\n',
    )
    const project = loadRunnerConfig(dir).projects[0]
    const source = new YamlDefinitionSource({ id: 'p', ...project?.source })

    expect(source.read().policies?.map(({ doc }) => Object.keys(doc.policies))).toEqual([['lane']])
    const [pipeline] = new SourceBuilder({ functions: { noop: () => undefined } })
      .build(source.read())
      .list()
    expect(pipeline?.ifRunning).toBe('interrupt')
    expect(pipeline?.maxRuns?.max).toBe(3)
  })

  it('una policy que no está en el proyecto no carga, diciendo cuáles hay', () => {
    const dir = config('      policies: ./policies\n      pipelines: ./pipelines\n')
    mkdirSync(join(dir, 'policies'))
    mkdirSync(join(dir, 'pipelines'))
    writeFileSync(join(dir, 'policies', 'lanes.yaml'), 'policies:\n  lane: { ifRunning: wait }\n')
    writeFileSync(
      join(dir, 'pipelines', 'p.yaml'),
      'id: p\non: [x]\npolicy: other\ndo: [ { function: noop } ]\n',
    )
    const project = loadRunnerConfig(dir).projects[0]
    const docs = new YamlDefinitionSource({ id: 'p', ...project?.source }).read()

    expect(() => new SourceBuilder({ functions: { noop: () => undefined } }).build(docs)).toThrow(
      /policy "other" no está .* hay: lane/,
    )
  })
})

describe('project.yaml events', () => {
  it('un evento propio valida el when de quien lo escucha y no avisa como "nadie lo publica"', () => {
    const dir = config('      events: ./events\n      pipelines: ./pipelines\n')
    mkdirSync(join(dir, 'events'))
    mkdirSync(join(dir, 'pipelines'))
    writeFileSync(
      join(dir, 'events', 'work.yaml'),
      'id: work.requested\nfields:\n  reason: string\n',
    )
    const pipeline = (field: string) =>
      writeFileSync(
        join(dir, 'pipelines', 'p.yaml'),
        `id: p\non: [work.requested]\nwhen: [ { field: ${field}, op: eq, value: x } ]\ndo: [ { function: noop } ]\n`,
      )
    const build = () => {
      const project = loadRunnerConfig(dir).projects[0]
      const source = new YamlDefinitionSource({ id: 'p', ...project?.source })
      const builder = new SourceBuilder({
        functions: { noop: () => undefined },
        events: new EventCatalog([]),
      })
      builder.build(source.read())
      return builder
    }

    pipeline('reason')
    expect(build().unknownTriggers).toEqual([])
    pipeline('reasn')
    expect(build).toThrow(/reasn/)
  })
})

describe('runner.yaml hosts.github', () => {
  function withHosts(hosts: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), hosts)
    return dir
  }

  it('without the key nothing changes: no hosts with a GitHub identity', () => {
    expect(loadRunnerConfig(withHosts('settings: {}\n')).hosts).toEqual({})
  })

  it('takes orgs, teams, deny and the name prefix, with a 5 min TTL by default', () => {
    const cfg = loadRunnerConfig(
      withHosts(
        'hosts:\n  github:\n    orgs: [acme]\n    teams: [acme/devs]\n    deny: [mallory]\n    namePrefix: dev-\n',
      ),
    )
    expect(cfg.hosts.github).toEqual({
      orgs: ['acme'],
      teams: ['acme/devs'],
      deny: ['mallory'],
      namePrefix: 'dev-',
      ttlSeconds: 300,
    })
  })

  it('needs an org or a team: otherwise any GitHub account would be a host', () => {
    expect(() =>
      loadRunnerConfig(withHosts('hosts:\n  github: { deny: [mallory], namePrefix: dev- }\n')),
    ).toThrow(/al menos una org o un equipo/)
  })

  it('needs a non-empty namePrefix: people hosts live apart from the shared-token ones', () => {
    expect(() => loadRunnerConfig(withHosts('hosts:\n  github: { orgs: [acme] }\n'))).toThrow()
    expect(() =>
      loadRunnerConfig(withHosts("hosts:\n  github: { orgs: [acme], namePrefix: '' }\n")),
    ).toThrow()
  })

  it('caps the TTL at 5 minutes and rejects a team that is not org/slug', () => {
    expect(() =>
      loadRunnerConfig(
        withHosts('hosts:\n  github: { orgs: [acme], namePrefix: dev-, ttlSeconds: 3600 }\n'),
      ),
    ).toThrow()
    expect(() =>
      loadRunnerConfig(withHosts('hosts:\n  github: { teams: [devs], namePrefix: dev- }\n')),
    ).toThrow(/org\/slug/)
  })
})

describe('runner.yaml mcp proxy', () => {
  function withMcp(mcp: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), mcp)
    return dir
  }

  it('takes readOnly and allowTools next to config, out of what reaches the providers', () => {
    const cfg = loadRunnerConfig(
      withMcp(
        'mcp:\n  - id: ci\n    config: { type: http, url: https://mcp.example.com/ci }\n    proxy: { readOnly: true, allowTools: [get_job_logs] }\n',
      ),
    )
    expect(cfg.mcp[0]?.proxy).toEqual({ readOnly: true, allowTools: ['get_job_logs'] })
    expect(cfg.mcp[0]?.config).toEqual({ type: 'http', url: 'https://mcp.example.com/ci' })
  })

  it('rejects a key it does not know', () => {
    expect(() =>
      loadRunnerConfig(
        withMcp(
          'mcp:\n  - id: ci\n    config: { type: http, url: https://x }\n    proxy: { readonly: true }\n',
        ),
      ),
    ).toThrow()
  })
})

describe('runner.yaml mcp: the read-only variant a subagent inherits', () => {
  const load = (mcp: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(join(dir, 'runner.yaml'), mcp)
    return loadRunnerConfig(dir)
  }
  const GITHUB =
    'mcp:\n  - id: github-mcp\n    config: { type: http, url: https://x/w }\n    readOnlyAs: github-mcp-readonly\n'

  it('takes assumeReadOnly: true and a readOnlyAs that points to one', () => {
    const cfg = load(
      `${GITHUB}  - id: github-mcp-readonly\n    config: { type: http, url: https://x/r }\n    assumeReadOnly: true\n`,
    )
    expect(cfg.mcp.map((entry) => [entry.assumeReadOnly, entry.readOnlyAs])).toEqual([
      [undefined, 'github-mcp-readonly'],
      [true, undefined],
    ])
  })

  it('rejects a readOnlyAs to a missing or unmarked MCP, and one with both', () => {
    expect(() => load(GITHUB)).toThrow(/no es un MCP de la lista/)
    expect(() =>
      load(`${GITHUB}  - id: github-mcp-readonly\n    config: { type: http, url: https://x/r }\n`),
    ).toThrow(/no está marcado assumeReadOnly: true/)
    expect(() =>
      load(
        'mcp:\n  - id: a\n    config: { type: http, url: https://x }\n    assumeReadOnly: true\n    readOnlyAs: a\n',
      ),
    ).toThrow(/no lleva readOnlyAs/)
  })
})

describe('runner.yaml mcp: assumeReadOnly is not proxy.readOnly', () => {
  it('a top-level readOnly does not load: the mark is assumeReadOnly, and it filters nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-runner-config-'))
    writeFileSync(
      join(dir, 'runner.yaml'),
      'mcp:\n  - id: a\n    config: { type: http, url: https://x }\n    readOnly: true\n',
    )
    expect(() => loadRunnerConfig(dir)).toThrow(/renombró a assumeReadOnly/)
  })
})
