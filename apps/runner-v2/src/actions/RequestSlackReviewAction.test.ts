import { describe, expect, it, vi } from 'bun:test'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { SlackClient } from '@ia-flow/slack-api'
import { RequestSlackReviewAction } from './RequestSlackReviewAction.js'

const TASK = { owner: 'acme', repo: 'subscriptions', number: 7, task: { branch: 'ia-flow/7' } }
const THREAD = 'https://x.slack.com/archives/CREV1/p1699999999123456'
const PROJECT = { slackReviewChannel: 'CREV1', slackReviewers: [{ id: 'U1' }] }

const ctx = (payload: Record<string, unknown> = TASK): PipelineExecutionContext => ({
  event: createEvent('issue.status_changed', payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'review',
})

function github(opts: {
  body?: string
  assignees?: string[]
  checks?: Array<{ id?: number; name?: string; status: string; conclusion: string | null }>
}) {
  const patched: string[] = []
  const requestJson = vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PATCH') {
      patched.push(JSON.parse(init.body ?? '{}').body)
      return {}
    }
    if (path.includes('/pulls?')) {
      return [
        {
          number: 12,
          title: 'Arregla X',
          html_url: 'https://github.com/pr/12',
          head: { sha: 'abc' },
        },
      ]
    }
    if (path.includes('/check-runs')) {
      return {
        check_runs: (opts.checks ?? [{ status: 'completed', conclusion: 'success' }]).map(
          (run) => ({
            name: 'ci',
            ...run,
          }),
        ),
      }
    }
    if (path.endsWith('/issues/7'))
      return {
        body: opts.body ?? 'El PRD',
        assignees: (opts.assignees ?? []).map((login) => ({ login })),
      }
    throw new Error(`no esperaba ${path}`)
  })
  return { client: { requestJson } as unknown as GithubClient, patched, requestJson }
}

/** `root`: el texto del mensaje que abrió el hilo (`conversations.replies`); sin él, esa
 *  llamada falla (como un Slack sin el scope). */
function slack(root?: string) {
  const posted: Array<Record<string, unknown>> = []
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('conversations.replies')) {
      return new Response(
        JSON.stringify(
          root === undefined
            ? { ok: false, error: 'missing_scope' }
            : { ok: true, messages: [{ ts: '1699999999.123456', text: root }] },
        ),
      )
    }
    if (url.includes('chat.postMessage')) {
      posted.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify({ ok: true, channel: 'CREV1', ts: '1699999999.123456' }))
    }
    return new Response(JSON.stringify({ ok: true, permalink: THREAD }))
  })
  return { client: new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never }), posted }
}

const action = (
  gh: ReturnType<typeof github>,
  sl: ReturnType<typeof slack>,
  repo = {},
  users: Record<string, { id: string }> = {},
  project: Record<string, unknown> = PROJECT,
) =>
  new RequestSlackReviewAction({
    github: gh.client,
    slack: sl.client,
    project,
    users,
    repo: () => repo,
  })

describe('request_slack_review', () => {
  it('opens the thread with the PR of the task and saves its link in the issue body', async () => {
    const gh = github({})
    const sl = slack()

    const result = await action(gh, sl).run(ctx(), {})

    expect(result).toBe(`Review pedido en Slack: ${THREAD}`)
    expect(sl.posted[0]).toMatchObject({ channel: 'CREV1' })
    expect(String(sl.posted[0]?.text)).toContain('<@U1>')
    expect(String(sl.posted[0]?.text)).toContain('https://github.com/pr/12')
    // El mensaje que abre el hilo trae el issue: una respuesta se resuelve a su task sin buscar.
    expect(String(sl.posted[0]?.text)).toContain('acme/subscriptions#7')
    expect(sl.posted[0]?.thread_ts).toBeUndefined()
    expect(gh.patched[0]).toContain('El PRD')
    expect(gh.patched[0]).toContain(`<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}`)
  })

  it('answers inside the previous thread, and the repo overrides the project', async () => {
    const gh = github({
      body: `El PRD\n\n<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\n<!-- /ia-flow:slack -->`,
    })
    // Un hilo que nació en el pedido de review: su raíz trae el PR.
    const sl = slack('<@U1> revisar\nhttps://github.com/pr/12\nIssue: acme/subscriptions#7')

    const result = await action(gh, sl, { slackReviewers: [{ id: 'U9' }] }).run(ctx(), {})

    expect(result).toBe(`Re-review pedido en el hilo: ${THREAD}`)
    expect(sl.posted[0]).toMatchObject({ thread_ts: '1699999999.123456' })
    expect(String(sl.posted[0]?.text)).toContain('<@U9>')
    expect(gh.patched).toEqual([])
  })

  it('a thread that was not born for this PR (its PRD): the first request goes inside, and the PR is noted', async () => {
    const section = `<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\n<!-- /ia-flow:slack -->`
    const gh = github({ body: `El PRD\n\n${section}` })
    const sl = slack('<@U2> el PRD quedó listo para revisar\nIssue: acme/subscriptions#7')

    const result = await action(gh, sl).run(ctx(), {})

    expect(result).toBe(`Review pedido en el hilo: ${THREAD}`)
    expect(sl.posted[0]).toMatchObject({ thread_ts: '1699999999.123456' })
    // El texto del primer pedido (el default trae «revisar y aprobar»), no el del re-review.
    expect(String(sl.posted[0]?.text)).toContain('revisar y aprobar')
    expect(String(sl.posted[0]?.text)).toContain('https://github.com/pr/12')
    expect(gh.patched[0]).toContain(`## Slack\n\n${THREAD}\nPR: https://github.com/pr/12`)
  })

  it('once the PR is noted in the block, the next request is a re-review without reading Slack', async () => {
    const gh = github({
      body: `<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\nPR: https://github.com/pr/12\n<!-- /ia-flow:slack -->`,
    })
    const sl = slack('el PRD quedó listo')

    const result = await action(gh, sl).run(ctx(), {})

    expect(result).toBe(`Re-review pedido en el hilo: ${THREAD}`)
    expect(String(sl.posted[0]?.text)).not.toContain('revisar y aprobar')
    expect(gh.patched).toEqual([])
  })

  it('a thread of an earlier PR of the task: the new PR gets the first request', async () => {
    const gh = github({
      body: `<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\n<!-- /ia-flow:slack -->`,
    })
    const sl = slack('<@U1> revisar\nhttps://github.com/pr/3\nIssue: acme/subscriptions#7')

    expect(await action(gh, sl).run(ctx(), {})).toBe(`Review pedido en el hilo: ${THREAD}`)
  })

  it('if the root of the thread cannot be read, it stays a re-review, as before', async () => {
    const gh = github({
      body: `<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\n<!-- /ia-flow:slack -->`,
    })
    const sl = slack()

    expect(await action(gh, sl).run(ctx(), {})).toBe(`Re-review pedido en el hilo: ${THREAD}`)
  })

  it('does not post while the CI runs, nor on red CI unless allowed', async () => {
    const sl = slack()
    await expect(
      action(github({ checks: [{ status: 'in_progress', conclusion: null }] }), sl).run(ctx(), {}),
    ).rejects.toMatchObject({
      name: 'CiRunningError',
      status: 409,
      message: expect.stringMatching(/^CI corriendo en el PR #12 \(ci\); reintentá/),
    })
    const red = github({ checks: [{ status: 'completed', conclusion: 'failure' }] })
    await expect(action(red, sl).run(ctx(), {})).rejects.toThrow(/rojo/)
    expect(sl.posted).toEqual([])
    await action(red, sl).run(ctx(), { allowFailedCi: true })
    expect(sl.posted).toHaveLength(1)
  })

  it('warns when the PR head moved after the gate reviewed it (a push during the review)', async () => {
    const sl = slack()
    await action(github({}), sl).run(ctx(), { reviewedSha: 'f00dbeef1' })
    expect(String(sl.posted[0]?.text)).toContain('fue sobre `f00dbee`; el PR ya está en `abc`')

    const same = slack()
    await action(github({}), same).run(ctx(), { reviewedSha: 'abc' })
    expect(String(same.posted[0]?.text)).not.toContain('⚠️')
  })

  it('a cancelled run superseded by a later success of the same check is not red CI', async () => {
    // tienda-web#4377: el duplicado de "Semantic Pull Requests" que cancela
    // `concurrency` quedaba en el commit y bloqueaba la card después del approved.
    const sl = slack()
    const gh = github({
      checks: [
        { id: 2, name: 'Semantic Pull Requests', status: 'completed', conclusion: 'success' },
        { id: 1, name: 'Semantic Pull Requests', status: 'completed', conclusion: 'cancelled' },
      ],
    })
    await action(gh, sl).run(ctx(), {})
    expect(sl.posted).toHaveLength(1)
  })

  it('a cancelled latest run is not ready: the request stops, like rollupCi', async () => {
    const sl = slack()
    const gh = github({
      checks: [
        { id: 1, name: 'Lint', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'Tests', status: 'completed', conclusion: 'cancelled' },
      ],
    })

    await expect(action(gh, sl).run(ctx(), {})).rejects.toThrow(/quedó cancelado \(Tests\)/)
    expect(sl.posted).toHaveLength(0)
  })

  it('with allowFailedCi a cancelled run goes through and the message warns to rerun it', async () => {
    const sl = slack()
    const gh = github({
      checks: [
        { id: 1, name: 'Lint', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'Tests', status: 'completed', conclusion: 'cancelled' },
      ],
    })

    const result = await action(gh, sl).run(ctx(), { allowFailedCi: true })

    expect(sl.posted).toHaveLength(1)
    const text = String(sl.posted[0]?.text)
    expect(text).toContain('⚠️ El CI quedó cancelado (Tests)')
    expect(text).toContain('Relanzalo desde el PR antes de mergear')
    expect(result).toContain('quedó cancelado (Tests)')
  })

  it('a green CI adds no warning', async () => {
    const sl = slack()
    await action(github({}), sl).run(ctx(), {})
    expect(String(sl.posted[0]?.text)).not.toContain('⚠️')
  })

  it('a real red wins over a cancelled run', async () => {
    const gh = github({
      checks: [
        { id: 1, name: 'Lint', status: 'completed', conclusion: 'failure' },
        { id: 2, name: 'Tests', status: 'completed', conclusion: 'cancelled' },
      ],
    })
    await expect(action(gh, slack()).run(ctx(), {})).rejects.toThrow(/terminó en rojo \(Lint\)/)
  })

  it('without a channel or reviewers, or without Slack, it says why', async () => {
    const gh = github({})
    const noChannel = new RequestSlackReviewAction({
      github: gh.client,
      slack: slack().client,
      project: {},
      repo: () => undefined,
    })
    await expect(noChannel.run(ctx(), {})).rejects.toThrow(/canal/)
    const off = new RequestSlackReviewAction({
      github: gh.client,
      slack: new SlackClient({ token: () => undefined }),
      project: PROJECT,
      repo: () => undefined,
    })
    await expect(off.run(ctx(), {})).rejects.toThrow(/SLACK_BOT_TOKEN/)
  })
})

describe('request_slack_review: the assignee', () => {
  const users = { julianjab: { id: 'UJULI' } }

  it('tags the assignee of the issue and the configured reviewers', async () => {
    const gh = github({ assignees: ['JulianJab'] })
    const sl = slack()
    await action(gh, sl, {}, users).run(ctx(), {})
    expect(String(sl.posted[0]?.text)).toContain('<@UJULI> <@U1>')
  })

  it('tags only the configured reviewers when the assignee is not in slack.users', async () => {
    const gh = github({ assignees: ['otro'] })
    const sl = slack()
    await action(gh, sl, {}, users).run(ctx(), {})
    const text = String(sl.posted[0]?.text)
    expect(text).toContain('<@U1>')
    expect(text).not.toContain('UJULI')
  })

  it('says who is missing from slack.users when there is nobody else to tag', async () => {
    const gh = github({ assignees: ['otro'] })
    const sl = slack()
    const project = { slackReviewChannel: 'CREV1' }
    await expect(action(gh, sl, {}, users, project).run(ctx(), {})).rejects.toThrow(
      /otro.*slack\.users/,
    )
    expect(sl.posted).toEqual([])
  })

  it('tags the assignee in the re-review too', async () => {
    const gh = github({
      assignees: ['julianjab'],
      body: `<!-- ia-flow:slack -->\n## Slack\n\n${THREAD}\n<!-- /ia-flow:slack -->`,
    })
    const sl = slack()
    await action(gh, sl, {}, users).run(ctx(), {})
    expect(String(sl.posted[0]?.text)).toContain('<@UJULI>')
    expect(sl.posted[0]?.thread_ts).toBeDefined()
  })
})
