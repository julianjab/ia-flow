import { describe, expect, it } from 'bun:test'
import type { GithubClient } from '@ia-flow/github-api'
import { IssueStatusBoard } from './IssueStatusBoard.js'
import { IssuesBoard, type RawIssueCard } from './IssuesBoard.js'

const repo = { owner: 'acme', repo: 'app' }
const statuses = ['Todo', 'Refine', 'Build', 'Review', 'Done']
const statusMap = {
  Todo: 'Todo',
  Refine: 'In progress',
  Build: 'In progress',
  Review: 'In review',
  Done: 'Done',
}

const issue = (number: number, status: string | null, labels: string[] = []): RawIssueCard => ({
  number,
  title: `#${number}`,
  url: `https://github.com/acme/app/issues/${number}`,
  updatedAt: '2026-12-01T00:00:00Z',
  labels: { nodes: labels.map((name) => ({ name })) },
  status: status ? { name: status } : null,
})

/** GitHub de mentira: una página de issues por GraphQL, un issue por REST, y anota lo que escribe. */
function github(nodes: RawIssueCard[] = [], rest: { status?: string; labels?: string[] } = {}) {
  const calls: string[] = []
  const queries: string[] = []
  const client = {
    graphql: async (query: string) => {
      queries.push(query)
      return { repository: { issues: { pageInfo: { hasNextPage: false }, nodes } } }
    },
    requestJson: async (path: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${path}${init.body ? ` ${init.body}` : ''}`)
      return {
        labels: (rest.labels ?? []).map((name) => ({ name })),
        ...(rest.status ? { status: { category: 'planned', id: 3, name: rest.status } } : {}),
      }
    },
    request: async (path: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${path}`)
      return { ok: true, status: 204 }
    },
  } as unknown as GithubClient
  return { client, calls, queries }
}

const boardWith = (client: GithubClient) =>
  new IssueStatusBoard('p', client, {
    repos: [repo],
    statuses,
    statusMap,
    fields: ['Task Type', 'Working'],
  })

describe('IssueStatusBoard cards', () => {
  it('reads the column from the native Status, and asks GraphQL for it', async () => {
    const { client, queries } = github([issue(1, 'Todo'), issue(2, 'In review', ['bug'])])
    const cards = await boardWith(client).cards()
    expect(cards.map((card) => [card.ref, card.status])).toEqual([
      ['acme/app#1', 'Todo'],
      ['acme/app#2', 'Review'],
    ])
    expect(queries[0]).toContain('status { name }')
  })

  it('a Status out of the map, or no Status, is no column', async () => {
    const { client } = github([issue(1, 'Not planned'), issue(2, null)])
    const cards = await boardWith(client).cards()
    expect(cards.map((card) => card.status)).toEqual([undefined, undefined])
  })

  it('a shared Status takes the column from the column label', async () => {
    const { client } = github([issue(1, 'In progress', ['status:build', 'bug'])])
    expect((await boardWith(client).cards())[0]?.status).toBe('Build')
  })

  it('a shared Status without a column label (or with one of another Status) is no column', async () => {
    const { client } = github([
      issue(1, 'In progress', ['bug']),
      issue(2, 'In progress', ['status:review']),
    ])
    const cards = await boardWith(client).cards()
    expect(cards.map((card) => card.status)).toEqual([undefined, undefined])
  })

  it('the blocked label works as in the labels board', async () => {
    const { client } = github([issue(1, 'Todo', ['blocked']), issue(2, 'Todo')])
    const cards = await boardWith(client).cards()
    expect(cards[0]?.labels).toContain('blocked')
    expect(cards[1]?.labels).not.toContain('blocked')
  })

  it('the intake reads the card of an issue by REST, with its native Status', async () => {
    const { client } = github([], { status: 'In progress', labels: ['status:refine'] })
    expect(await boardWith(client).intake.cardOf({ ...repo, number: 7 })).toEqual({
      itemId: 'acme/app#7',
      status: 'Refine',
      type: 'technical',
    })
  })
})

describe('IssueStatusBoard writes', () => {
  const path = '/repos/acme/app/issues/5'

  it('a move to a column with its own Status patches the Status by its name', async () => {
    const { client, calls } = github([], { status: 'Todo' })
    await boardWith(client).setFields({ ...repo, number: 5 }, { Status: 'review' })
    expect(calls).toEqual([`GET ${path}`, `PATCH ${path} {"status":"In review"}`])
  })

  it('… and takes off a column label left from a shared Status', async () => {
    const { client, calls } = github([], { status: 'In progress', labels: ['status:build'] })
    await boardWith(client).setFields({ ...repo, number: 5 }, { Status: 'Review' })
    expect(calls).toEqual([
      `GET ${path}`,
      `PATCH ${path} {"status":"In review"}`,
      `GET ${path}`,
      `DELETE ${path}/labels/status%3Abuild`,
    ])
  })

  it('a move to a shared Status puts the column label first, then patches the Status', async () => {
    const { client, calls } = github([], { status: 'Todo' })
    await boardWith(client).setFields({ ...repo, number: 5 }, { Status: 'Build' })
    expect(calls).toEqual([
      `GET ${path}`,
      `GET ${path}`,
      `POST ${path}/labels {"labels":["status:build"]}`,
      `PATCH ${path} {"status":"In progress"}`,
    ])
  })

  it('a move between columns of the same Status only changes the label', async () => {
    const { client, calls } = github([], { status: 'In progress', labels: ['status:refine'] })
    await boardWith(client).setFields({ ...repo, number: 5 }, { Status: 'Build' })
    expect(calls).toEqual([
      `GET ${path}`,
      `GET ${path}`,
      `POST ${path}/labels {"labels":["status:build"]}`,
      `DELETE ${path}/labels/status%3Arefine`,
    ])
    expect(calls.some((call) => call.startsWith('PATCH'))).toBe(false)
  })

  it('the other fields stay labels, and a column out of the board is refused', async () => {
    const { client, calls } = github([], { status: 'Todo' })
    const board = boardWith(client)
    await board.setFields({ ...repo, number: 5 }, { 'Task Type': 'Functional' })
    expect(calls).toEqual([
      `GET ${path}`,
      `POST ${path}/labels {"labels":["task-type:functional"]}`,
    ])
    await expect(board.setFields({ ...repo, number: 5 }, { Status: 'Archive' })).rejects.toThrow(
      /no es una opción de "Status"/,
    )
  })

  it('writes with the client it is given (the person, not the runner)', async () => {
    const runner = github([], { status: 'Todo' })
    const person = github([], { status: 'Todo' })
    await boardWith(runner.client)
      .writerFor(person.client)
      .setFields({ ...repo, number: 5 }, { Status: 'Done' })
    expect(runner.calls).toEqual([])
    expect(person.calls).toContain(`PATCH ${path} {"status":"Done"}`)
  })
})

/** Un webhook `issues` del repo, con el Status nativo que tiene el issue. */
const event = (
  action: string,
  status: string | null,
  labels: string[],
  extra: Record<string, unknown> = {},
) => ({
  action,
  issue: {
    number: 9,
    title: 't',
    body: '',
    labels: labels.map((name) => ({ name })),
    status: status ? { category: 'started', id: 4, name: status } : null,
  },
  repository: { name: 'app', owner: { login: 'acme' } },
  sender: { login: 'someone' },
  ...extra,
})

const statusChanged = (to: string, from: string | undefined, labels: string[] = []) =>
  event('status_changed', to, labels, {
    status: { category: 'started', id: 4, name: to },
    ...(from ? { changes: { status: { from: { category: 'planned', id: 3, name: from } } } } : {}),
  })

describe('IssueStatusBoard intake', () => {
  const board = boardWith(github().client)

  it('issues.status_changed to a Status of its own is a column change, in columns', () => {
    expect(board.locate('issues', statusChanged('In review', 'Todo'))).toEqual({
      owner: 'acme',
      repo: 'app',
      number: 9,
      emit: 'issue.status_changed',
      status: 'Review',
      extra: { action: 'status_changed', from: 'Todo', to: 'Review', sender: 'someone' },
    })
  })

  it('the first Status of an issue comes with changes.status.from = null: a change with no from', () => {
    // La forma de las entregas reales: GitHub manda `from: null` la primera vez que se pone Status.
    const first = event('status_changed', 'In review', [], {
      status: { category: 'started', id: 8, name: 'In review' },
      changes: { status: { from: null } },
    })
    expect(board.locate('issues', first)).toEqual({
      owner: 'acme',
      repo: 'app',
      number: 9,
      emit: 'issue.status_changed',
      status: 'Review',
      extra: { action: 'status_changed', to: 'Review', sender: 'someone' },
    })
  })

  it('issues.status_changed to a Status out of the map changes no column', () => {
    expect(board.locate('issues', statusChanged('Not planned', 'Todo'))).toEqual({
      skip: 'Status "Not planned" no es una columna de p',
    })
  })

  it('to a shared Status, the column comes from the label the issue has', () => {
    expect(
      board.locate('issues', statusChanged('In progress', 'Todo', ['status:build'])),
    ).toMatchObject({ emit: 'issue.status_changed', status: 'Build', extra: { from: 'Todo' } })
    expect(board.locate('issues', statusChanged('In progress', 'Todo', ['bug']))).toEqual({
      skip: 'Status "In progress" es de varias columnas (Refine, Build) y el issue no tiene el label de ninguna',
    })
  })

  it('a column label between columns of the current Status is the column change', () => {
    const labels = ['status:refine', 'status:build']
    expect(
      board.locate(
        'issues',
        event('labeled', 'In progress', labels, { label: { name: 'status:build' } }),
      ),
    ).toMatchObject({
      emit: 'issue.status_changed',
      status: 'Build',
      extra: { label: 'status:build', from: 'Refine', to: 'Build' },
    })
  })

  it('a column label of another Status wakes nobody: the Status says the column', () => {
    expect(
      board.locate(
        'issues',
        event('labeled', 'Todo', ['status:build'], { label: { name: 'status:build' } }),
      ),
    ).toHaveProperty('skip')
    expect(
      board.locate(
        'issues',
        event('unlabeled', 'In progress', [], { label: { name: 'status:refine' } }),
      ),
    ).toEqual({ skip: 'Status sin cambio (se sacó status:refine)' })
  })

  it('other labels behave as in the labels board', () => {
    const human = event('labeled', 'Todo', ['bug'], { label: { name: 'bug' } })
    expect(board.locate('issues', human)).toMatchObject({ emit: 'issue.labeled' })
    const working = event('labeled', 'Todo', [], { label: { name: 'working:yes' } })
    expect(board.locate('issues', working)).toEqual({
      skip: 'working:yes es un campo que escribe el runner',
    })
  })

  it('the synthetic "card arrived at X" is read back as that column change', () => {
    const card = { ref: 'acme/app#9', title: 't', labels: ['status:refine'] }
    for (const column of ['Review', 'Build']) {
      const delivery = board.statusChange(card as never, column, 'someone')
      expect(board.locate(delivery.event, delivery.payload)).toMatchObject({
        number: 9,
        emit: 'issue.status_changed',
        status: column,
      })
    }
  })
})

describe('a labels board (kind: issues)', () => {
  it('ignores issues.status_changed, as before', () => {
    const labels = new IssuesBoard('p', github().client, { repos: [repo], statuses })
    expect(labels.locate('issues', statusChanged('In review', 'Todo'))).toEqual({
      skip: 'issues.status_changed',
    })
  })
})
