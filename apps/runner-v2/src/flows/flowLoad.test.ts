import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentDoc, Catalogs, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { GithubClient } from '@ia-flow/github-api'
import type { FlowInput } from '@ia-flow/shared'
import { SlackClient } from '@ia-flow/slack-api'
import { NodeShellRunner, WorkspaceManager, WorkspaceSession } from '@ia-flow/workspace'
import { BUILTIN_ACTIONS } from '../actions/builtin/index.js'
import type { RunnerServices } from '../actions/defineAction.js'
import { loadActions } from '../actions/loader.js'
import { AssistantDesk } from '../assistant/AssistantDesk.js'
import { createBoards } from '../board/createBoards.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { LocalClaims } from '../engine/LocalClaims.js'
import { TaskDesk } from '../inbox/TaskDesk.js'
import { UserCommentLedger } from '../intake/heldComments.js'
import { workspaceTargetFor } from '../workspace/workspaceTarget.js'
import { readCards } from './cards/readCards.js'
import { buildFlowCatalog } from './flowCatalog.js'
import { flowProblems, writesOf } from './flowDefinitions.js'
import { runnerFlowCatalogs } from './runnerDefinitions.js'

const ROOT = join(tmpdir(), 'ia-flow-flow-load')

/** Un runner con el proyecto `web` sobre el Project o/7, montado con las acciones del runner (no
 *  con ANY_ACTION_CATALOGS): las de proyecto se arman con el proyecto de la fuente. */
async function runner() {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'cfg-'))
  writeFileSync(
    join(dir, 'runner.yaml'),
    'sources:\n  projects:\n    web: { board: https://github.com/orgs/o/projects/7 }\n',
  )
  const cfg = loadRunnerConfig(dir)
  const github = new GithubClient({ auth: { getToken: async () => 'test' } })
  const workspace = new WorkspaceManager(new NodeShellRunner(), {
    reposBase: join(dir, 'repos'),
    worktreeBase: join(dir, 'worktrees'),
  })
  const services: RunnerServices = {
    github,
    workspace,
    session: new WorkspaceSession(workspace, workspaceTargetFor),
    gitCredential: async () => undefined,
    slack: new SlackClient({ token: 'test' }),
    slackUsers: {},
    boards: createBoards(cfg.projects, github),
    assistant: new AssistantDesk(),
    tasks: new TaskDesk(),
    userComments: new UserCommentLedger(),
    localClaims: new LocalClaims(undefined),
    log: () => {},
  }
  const loaded = await loadActions(cfg.actions, cfg.projects, services, BUILTIN_ACTIONS)
  const catalogs: Catalogs = { ...loaded.catalogs }
  return {
    catalogs,
    forFlow: runnerFlowCatalogs(cfg.projects, {
      catalogs,
      catalogsFor: (project) => ({
        ...catalogs,
        ...loaded.catalogsFor(project, {
          ...services,
          boards: createBoards([project], github),
        }),
      }),
    }),
  }
}

const catalog = buildFlowCatalog({ repos: ['o/web'], projects: [] })

const dev: AgentDoc = {
  id: 'dev',
  provider: 'anthropic-api',
  prompt: 'Construí.',
  routes: {
    done: { to: { action: 'update_issue', with: { status: 'Review' } } },
    split: { to: { action: 'create_github_issue', with: { title: 'Otra' } } },
  },
}
const build: PipelineDoc = {
  id: 'build',
  on: ['issue.status_changed'],
  when: [{ field: 'item.status', op: 'eq', value: 'Build' }],
  do: [{ agent: 'dev' }],
}

const flow = (source: FlowInput['source']): FlowInput => ({
  name: 'Web',
  paused: false,
  repos: ['o/web'],
  source,
  template: 'basic',
  board: readCards([dev], [build], writesOf(catalog)),
})

describe('un flujo con las acciones reales del runner', () => {
  it('does not load project actions as a source that is not a project', async () => {
    const { catalogs } = await runner()
    const [problem] = flowProblems(flow({ kind: 'project', owner: 'o', number: 7 }), {
      catalog,
      catalogs,
    })
    expect(problem).toContain('no va en la fuente flow')
  })

  it('loads as the project of the config that reads its board', async () => {
    const { forFlow } = await runner()
    const input = flow({ kind: 'project', owner: 'o', number: 7 })
    expect(forFlow(input).sourceId).toBe('web')
    expect(flowProblems(input, { catalog, ...forFlow(input) })).toEqual([])
  })

  it('loads a new flow as a project made with its board and its repos', async () => {
    const { forFlow } = await runner()
    for (const source of [
      { kind: 'project', owner: 'o', number: 99 },
      { kind: 'issue_status' },
      { kind: 'issues', project: 'nope' },
    ] as FlowInput['source'][]) {
      const input = flow(source)
      expect(forFlow(input).sourceId).toBe('flow')
      expect(flowProblems(input, { catalog, ...forFlow(input) })).toEqual([])
    }
  })
})
