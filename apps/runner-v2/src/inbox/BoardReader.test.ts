import { describe, expect, it } from 'bun:test'
import { createEvent } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { BoardReader, toBoardCard, toBoardMeta } from './BoardReader.js'
import { summarizeEvent } from './eventSummary.js'
import { InboxSection } from './InboxSection.js'
import { TaskActions } from './TaskActions.js'

const item = (content: Record<string, unknown>, patch: Record<string, unknown> = {}) => ({
  id: 'PVTI_1',
  updatedAt: '2026-09-29T10:00:00Z',
  fieldValues: {
    nodes: [
      { name: 'Build', field: { name: 'Status' } },
      { name: 'Technical', field: { name: 'Task Type' } },
    ],
  },
  content: {
    number: 7,
    title: 'Una tarea',
    url: 'https://github.com/acme/subs/issues/7',
    state: 'OPEN',
    repository: { name: 'subs', owner: { login: 'acme' } },
    labels: { nodes: [{ name: 'blocked' }] },
    ...content,
  },
  ...patch,
})

describe('toBoardCard', () => {
  it('reads status, type, labels, open blockers and the open PR that closes it', () => {
    const card = toBoardCard(
      item({
        closedByPullRequestsReferences: {
          nodes: [
            {
              number: 3,
              state: 'MERGED',
              repository: { name: 'subs', owner: { login: 'acme' } },
            },
            {
              number: 4,
              state: 'OPEN',
              url: 'pr-url',
              repository: { name: 'subs', owner: { login: 'acme' } },
            },
          ],
        },
        blockedBy: {
          nodes: [
            { number: 2, state: 'OPEN', repository: { name: 'subs', owner: { login: 'acme' } } },
            {
              number: 1,
              state: 'CLOSED',
              repository: { name: 'subs', owner: { login: 'acme' } },
            },
          ],
        },
      }),
      { projectId: 'p', board: { owner: 'acme', number: 119 } },
    )
    expect(card).toEqual({
      ref: 'acme/subs#7',
      itemId: 'PVTI_1',
      projectId: 'p',
      title: 'Una tarea',
      url: 'https://github.com/acme/subs/issues/7',
      status: 'Build',
      taskType: 'Technical',
      labels: ['blocked'],
      updatedAt: '2026-09-29T10:00:00Z',
      blockedBy: ['acme/subs#2'],
      pr: { number: 4, url: 'pr-url' },
    })
  })

  it('a stacked PR (not linked by GitHub) comes from the branch linked to the issue', () => {
    const card = toBoardCard(
      item({
        closedByPullRequestsReferences: { nodes: [] },
        linkedBranches: {
          nodes: [
            { ref: null },
            { ref: { associatedPullRequests: { nodes: [{ number: 9, url: 'stacked-url' }] } } },
          ],
        },
      }),
      { projectId: 'p', board: { owner: 'acme', number: 119 } },
    )
    expect(card?.pr).toEqual({ number: 9, url: 'stacked-url' })
  })

  it('reads who the card is for: assignees, author and the reviewers its PR asked for', () => {
    const card = toBoardCard(
      item({
        author: { login: 'ana' },
        assignees: { nodes: [{ login: 'beto' }] },
        closedByPullRequestsReferences: {
          nodes: [
            {
              number: 4,
              state: 'OPEN',
              url: 'pr-url',
              repository: { name: 'subs', owner: { login: 'acme' } },
              reviewRequests: { nodes: [{ requestedReviewer: { login: 'cami' } }] },
            },
          ],
        },
      }),
      { projectId: 'p', board: { owner: 'acme', number: 119 } },
    )
    expect(card).toMatchObject({ assignees: ['beto'], author: 'ana', reviewRequests: ['cami'] })
  })

  it('reads the CI of the head of the PR from its statusCheckRollup', () => {
    const spec = { projectId: 'p', board: { owner: 'acme', number: 119 } }
    const withRollup = (state: string | null) =>
      toBoardCard(
        item({
          closedByPullRequestsReferences: {
            nodes: [
              {
                number: 4,
                state: 'OPEN',
                repository: { name: 'subs', owner: { login: 'acme' } },
                commits: {
                  nodes: [{ commit: { statusCheckRollup: state === null ? null : { state } } }],
                },
              },
            ],
          },
        }),
        spec,
      )?.ci
    expect(withRollup('SUCCESS')).toBe('success')
    expect(withRollup('PENDING')).toBe('pending')
    expect(withRollup('EXPECTED')).toBe('pending')
    expect(withRollup('FAILURE')).toBe('failure')
    expect(withRollup('ERROR')).toBe('failure')
    // Sin checks ni statuses no hay nada que esperar.
    expect(withRollup(null)).toBeUndefined()
  })

  it('skips closed issues and archived items', () => {
    const spec = { projectId: 'p', board: { owner: 'acme', number: 119 } }
    expect(toBoardCard(item({ state: 'CLOSED' }), spec)).toBeUndefined()
    expect(toBoardCard(item({}, { isArchived: true }), spec)).toBeUndefined()
    expect(toBoardCard(item({}), spec)).toMatchObject({ ref: expect.any(String) })
  })
})

describe('toBoardCard — epic', () => {
  const spec = { projectId: 'p', board: { owner: 'acme', number: 119 } }

  it('a sub-issue carries its parent as the epic, with how many sub-issues closed', () => {
    const card = toBoardCard(
      item({
        parent: {
          number: 255,
          title: 'Rediseño de la bandeja',
          repository: { name: 'ia-flow', owner: { login: 'julianjab' } },
          subIssuesSummary: { completed: 3, total: 8 },
        },
      }),
      spec,
    )
    expect(card?.epic).toEqual({
      ref: 'julianjab/ia-flow#255',
      title: 'Rediseño de la bandeja',
      done: 3,
      total: 8,
    })
  })

  it('a task without a parent has no epic', () => {
    expect(toBoardCard(item({ parent: null }), spec)).not.toHaveProperty('epic')
    expect(toBoardCard(item({}), spec)).not.toHaveProperty('epic')
  })
})

describe('BoardReader', () => {
  const spec = { projectId: 'p', board: { owner: 'acme', number: 119 } }
  const page = (content: Record<string, unknown>) => ({
    repositoryOwner: {
      projectV2: {
        items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [item(content)] },
      },
    },
  })
  const parent = {
    number: 9,
    title: 'Épica',
    repository: { name: 'subs', owner: { login: 'acme' } },
    subIssuesSummary: { completed: 1, total: 2 },
  }

  it('asks for the parent and maps it to the epic', async () => {
    const queries: string[] = []
    const client = {
      graphql: async (query: string) => {
        queries.push(query)
        return page({ parent })
      },
    } as unknown as GithubClient
    const [card] = await new BoardReader(client).cards(spec)
    expect(queries[0]).toContain('subIssuesSummary { completed total }')
    expect(card?.epic).toEqual({ ref: 'acme/subs#9', title: 'Épica', done: 1, total: 2 })
  })

  it('if GitHub rejects parent, it reads the board without epics (and keeps the blockers)', async () => {
    const queries: string[] = []
    const client = {
      graphql: async (query: string) => {
        queries.push(query)
        if (query.includes('subIssuesSummary')) {
          throw new Error("Field 'subIssuesSummary' doesn't exist on type 'Issue'")
        }
        return page({})
      },
    } as unknown as GithubClient
    const reader = new BoardReader(client)
    const [card] = await reader.cards(spec)
    expect(card).toMatchObject({ ref: 'acme/subs#7' })
    expect(card).not.toHaveProperty('epic')
    expect(queries).toHaveLength(2)
    expect(queries[1]).toContain('blockedBy')
    expect(queries[1]).not.toContain('parent')
    // Lo aprendió: la próxima lectura ya no lo pide.
    reader.invalidate()
    await reader.cards(spec)
    expect(queries).toHaveLength(3)
    expect(queries[2]).not.toContain('parent')
  })

  it('asks GitHub for the open items only (one page instead of the whole history)', async () => {
    const queries: string[] = []
    const client = {
      graphql: async (query: string) => {
        queries.push(query)
        return page({})
      },
    } as unknown as GithubClient
    await new BoardReader(client).cards(spec)
    expect(queries[0]).toContain('items(first: 100, after: $after, query: "is:open")')
  })

  it('asks for the PR of a linked branch only for a project that stacks PRs', async () => {
    const queries: string[] = []
    const client = {
      graphql: async (query: string) => {
        queries.push(query)
        return page({})
      },
    } as unknown as GithubClient
    const reader = new BoardReader(client)
    await reader.cards(spec)
    await reader.cards({ ...spec, stacking: true })
    expect(queries[0]).not.toContain('linkedBranches')
    expect(queries[1]).toContain('linkedBranches')
  })

  it('if GitHub rejects items(query:), it pages everything and filters the closed ones itself', async () => {
    const queries: string[] = []
    const client = {
      graphql: async (query: string) => {
        queries.push(query)
        if (query.includes('query: "is:open"')) {
          throw new Error("Field 'items' doesn't accept argument 'query'")
        }
        return page({})
      },
    } as unknown as GithubClient
    const reader = new BoardReader(client)
    const [card] = await reader.cards(spec)
    expect(card).toMatchObject({ ref: 'acme/subs#7' })
    expect(queries).toHaveLength(2)
    expect(queries[1]).not.toContain('is:open')
    expect(queries[1]).toContain('blockedBy')
  })

  const stateOf = { state: 'OPEN', repository: { name: 'subs', owner: { login: 'acme' } } }

  it('asks for the CI and reviewers of the PRs apart, only for the ones the cards show', async () => {
    const calls: Array<{ query: string; variables: unknown }> = []
    const client = {
      graphql: async (query: string, variables: unknown) => {
        calls.push({ query, variables })
        if (query.includes('nodes(ids:')) {
          const commits = { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] }
          return { nodes: [{ id: 'PR_4', commits }] }
        }
        return page({
          closedByPullRequestsReferences: {
            nodes: [{ id: 'PR_4', number: 4, url: 'u', ...stateOf }],
          },
        })
      },
    } as unknown as GithubClient
    const [card] = await new BoardReader(client).cards(spec)
    expect(calls[0]?.query).not.toContain('statusCheckRollup')
    expect(calls[1]?.variables).toEqual({ ids: ['PR_4'] })
    expect(card?.ci).toBeDefined()
  })

  it('reads one card from its issue, the item of this project only', async () => {
    const calls: unknown[] = []
    const client = {
      graphql: async (_query: string, variables: unknown) => {
        calls.push(variables)
        const inProject = (number: number, id: string) => ({
          ...item({}, { id }),
          project: { number, owner: { login: 'Acme' } },
        })
        return {
          repository: {
            issue: { projectItems: { nodes: [inProject(3, 'other'), inProject(119, 'mine')] } },
          },
        }
      },
    } as unknown as GithubClient
    const reader = new BoardReader(client)
    expect(await reader.card(spec, 'acme/subs#7')).toMatchObject({ itemId: 'mine' })
    expect(calls).toEqual([{ owner: 'acme', repo: 'subs', number: 7 }])
    const elsewhere = { ...spec, board: { owner: 'acme', number: 5 } }
    expect(await reader.card(elsewhere, 'acme/subs#7')).toBeUndefined()
  })

  it('an error that is not about an optional field still fails', async () => {
    const client = {
      graphql: async () => {
        throw new Error('Bad credentials')
      },
    } as unknown as GithubClient
    await expect(new BoardReader(client).cards(spec)).rejects.toThrow('Bad credentials')
  })
})

describe('summarizeEvent', () => {
  it('keeps what explains the event: field, from→to, author and a comment excerpt', () => {
    const raw = createEvent('github.projects_v2_item', {
      action: 'edited',
      changes: {
        field_value: { field_name: 'Status', from: { name: 'Refine' }, to: { name: 'Build' } },
      },
      sender: { login: 'julian' },
    })
    expect(summarizeEvent(raw, 140)).toEqual({
      action: 'edited',
      field: 'Status',
      from: 'Refine',
      to: 'Build',
      author: 'julian',
    })
    const comment = createEvent(
      'issue_comment',
      { body: `${'a'.repeat(200)}`, author: 'ana' },
      { scope: { issue: 'o/r#1' } },
    )
    const summary = summarizeEvent(comment, 20)
    expect(summary.comment).toHaveLength(20)
    expect(summary).toMatchObject({ author: 'ana', issue: 'o/r#1' })
    expect(summarizeEvent(comment, 0).comment).toBeUndefined()
  })
})

describe('toBoardMeta', () => {
  const board = { owner: 'acme', number: 119 }
  it('the project page, its first board view and the Status columns in order', () => {
    const meta = toBoardMeta(
      {
        repositoryOwner: {
          projectV2: {
            url: 'https://github.com/orgs/acme/projects/119',
            views: {
              nodes: [
                { number: 1, layout: 'TABLE_LAYOUT' },
                { number: 3, layout: 'BOARD_LAYOUT' },
              ],
            },
            field: { options: [{ name: 'Backlog' }, { name: 'Review' }] },
          },
        },
      },
      board,
    )
    expect(meta).toEqual({
      url: 'https://github.com/orgs/acme/projects/119',
      boardUrl: 'https://github.com/orgs/acme/projects/119/views/3',
      statuses: ['Backlog', 'Review'],
    })
  })

  it('without an answer, the links that can be built and no column order', () => {
    expect(toBoardMeta({}, board)).toEqual({
      url: 'https://github.com/orgs/acme/projects/119',
      boardUrl: 'https://github.com/orgs/acme/projects/119',
      statuses: [],
    })
  })

  it("a personal account's board falls back to its /users/ page", () => {
    const meta = toBoardMeta({}, { owner: 'julianjab', number: 2, ownerKind: 'users' })
    expect(meta.url).toBe('https://github.com/users/julianjab/projects/2')
  })
})

describe('TaskActions', () => {
  it('answer and unblock comments, takes blocked off and only then moves the card back', async () => {
    const calls: string[] = []
    const actions = new TaskActions({
      inbox: {
        taskFacts: async () => undefined,
        item: async () => ({
          ref: 'o/r#1',
          project_id: 'p',
          title: 't',
          url: 'u',
          group: 'need',
          kind: 'doubt',
          labels: ['blocked'],
          why: 'duda',
          since: '',
          actions: ['answer_and_unblock'],
        }),
      },
      boards: {
        writerFor: () => ({
          setFields: async (_issue, set) => {
            calls.push(`BOARD ${JSON.stringify(set)}`)
          },
        }),
      },
      settings: InboxSection.parse({}),
      redispatch: async () => 'ok',
      rerunReview: async () => 'ok',
      rerunStage: async () => 'ok',
      stop: () => 'ok',
      resumeStage: () => 'Refine',
      taskActions: () => ({}),
      instantiate: () => {
        throw new Error('sin actions')
      },
      changed: () => {},
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return Response.json(
          String(input).endsWith('/repos/o/r') ? { permissions: { push: true } } : {},
        )
      }) as typeof fetch,
    })
    await expect(
      actions.run('o/r#1', { action: 'answer_and_unblock' }, { token: 't', login: 'julian' }),
    ).rejects.toThrow(/comentario/)
    const done = await actions.run(
      'o/r#1',
      { action: 'answer_and_unblock', comment: 'Sólo upgrades.' },
      { token: 't', login: 'julian' },
    )
    expect(done).toMatchObject({ ok: true, github_login: 'julian' })
    expect(calls).toEqual([
      'GET https://api.github.com/repos/o/r',
      'POST https://api.github.com/repos/o/r/issues/1/comments',
      'DELETE https://api.github.com/repos/o/r/issues/1/labels/blocked',
      'BOARD {"Status":"Refine"}',
    ])
  })

  it('answer and unblock refuses, without touching GitHub, when it cannot tell the stage', async () => {
    const calls: string[] = []
    const actions = new TaskActions({
      inbox: {
        taskFacts: async () => undefined,
        item: async () => ({
          ref: 'o/r#1',
          project_id: 'p',
          title: 't',
          url: 'u',
          group: 'need',
          kind: 'doubt',
          labels: ['blocked'],
          why: 'duda',
          since: '',
          actions: ['answer_and_unblock'],
        }),
      },
      boards: { writerFor: () => undefined },
      settings: InboxSection.parse({}),
      redispatch: async () => 'ok',
      rerunReview: async () => 'ok',
      rerunStage: async () => 'ok',
      stop: () => 'ok',
      resumeStage: () => undefined,
      taskActions: () => ({}),
      instantiate: () => {
        throw new Error('sin actions')
      },
      changed: () => {},
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return Response.json({ permissions: { push: true } })
      }) as typeof fetch,
    })
    await expect(
      actions.run(
        'o/r#1',
        { action: 'answer_and_unblock', comment: 'Sólo upgrades.' },
        { token: 't', login: 'julian' },
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([])
  })
})
