import { describe, expect, it } from 'bun:test'
import { GithubClient } from '@ia-flow/github-api'
import type { AssistantProposal } from '@ia-flow/shared'
import { assertActorCanPush, assertLoginCanPush } from './pushAccess.js'
import { repoOfProposal, signedBy, slackProposalExecutor } from './slackProposalExecutor.js'

/** Un cliente de GitHub con respuestas por ruta, que anota cada pedido. */
function github(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: Array<{ path: string; body?: unknown }> = []
  const client = new GithubClient({
    auth: { getToken: async () => 'runner-token' },
    fetchImpl: (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      calls.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
      const route = routes[path]
      return route ? route() : new Response('{}', { status: 404 })
    }) as never,
  })
  return { client, calls }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const LINK = 'https://acme.slack.com/archives/D1/p50'
const PERMISSION = '/repos/acme/api/collaborators/alice/permission'

describe('assertLoginCanPush', () => {
  it('passes with write, maintain or admin for that same login', async () => {
    for (const permission of ['write', 'maintain', 'admin']) {
      const { client } = github({
        [PERMISSION]: () => json({ permission, user: { login: 'Alice' } }),
      })
      await assertLoginCanPush(client, { owner: 'acme', repo: 'api' }, 'alice')
    }
  })

  it('fails closed: read, not a collaborator, another login, an error or the network', async () => {
    const target = { owner: 'acme', repo: 'api' }
    const cases: Array<[() => Response | Promise<Response>, RegExp]> = [
      [() => json({ permission: 'read', user: { login: 'alice' } }), /no tiene permiso/],
      [() => json({ message: 'Not Found' }, 404), /no tiene permiso/],
      [() => json({ permission: 'admin', user: { login: 'bob' } }), /no tiene permiso/],
      [() => json({ message: 'Forbidden' }, 403), /no pude consultar/],
      [() => json({}, 500), /no pude consultar/],
      [
        () => {
          throw new Error('ECONNRESET')
        },
        /no pude consultar/,
      ],
    ]
    for (const [route, error] of cases) {
      const { client } = github({ [PERMISSION]: route })
      await expect(assertLoginCanPush(client, target, 'alice')).rejects.toThrow(error)
    }
  })
})

describe('assertActorCanPush', () => {
  it('on behalf of a login, asks for that login; with a token, for the token owner', async () => {
    const { client, calls } = github({
      [PERMISSION]: () => json({ permission: 'write', user: { login: 'alice' } }),
      '/repos/acme/api': () => json({ permissions: { push: true } }),
    })
    const target = { owner: 'acme', repo: 'api' }
    await assertActorCanPush(client, target, { client, login: 'alice', onBehalfOf: true })
    await assertActorCanPush(client, target, { token: 't', login: 'alice' })
    expect(calls.map((call) => call.path)).toEqual([PERMISSION, '/repos/acme/api'])
  })
})

describe('slackProposalExecutor', () => {
  const deps = (visibility: 'private' | 'public' = 'private') => {
    const calls: Array<{ what: string; args: unknown[] }> = []
    const { client, calls: http } = github({
      [PERMISSION]: () => json({ permission: 'write', user: { login: 'alice' } }),
      '/repos/acme/api/issues': () => json({ number: 42 }),
      '/repos/acme/api': () => json({ private: visibility === 'private' }),
    })
    const result = (message: string) => ({ ok: true, message, github_login: 'alice' })
    return {
      calls,
      http,
      client,
      executor: slackProposalExecutor({
        githubForRepo: () => client,
        actions: {
          run: async (...args: unknown[]) => {
            calls.push({ what: 'run', args })
            return result('hecho')
          },
        } as never,
        moves: {
          move: async (...args: unknown[]) => {
            calls.push({ what: 'move', args })
            return result('movida a Build')
          },
          labels: async (...args: unknown[]) => {
            calls.push({ what: 'labels', args })
            return result('labels')
          },
          add: async (...args: unknown[]) => {
            calls.push({ what: 'add', args })
            return { ...result('en Todo'), ref: 'acme/api#42' }
          },
        } as never,
      }),
    }
  }

  it('runs a task action in the name of the login, with the runner client, signing the comment', async () => {
    const t = deps()
    const proposal: AssistantProposal = {
      id: 'p',
      ref: 'acme/api#7',
      action: 'comment',
      label: 'Comentar',
      reason: '',
      comment: 'listo',
    }
    expect(await t.executor.execute(proposal, { login: 'alice', link: LINK })).toBe('hecho')
    const [ref, request, actor] = (t.calls[0]?.args ?? []) as [string, { comment: string }, unknown]
    expect(ref).toBe('acme/api#7')
    expect(request.comment).toBe(signedBy('listo', 'alice', LINK))
    expect(request.comment).toContain(`[desde Slack](${LINK})`)
    expect(actor).toEqual({ client: t.client, login: 'alice', onBehalfOf: true, link: LINK })
  })

  it('in a public repo (or when GitHub does not say), the signature has no link to Slack', async () => {
    const t = deps('public')
    await t.executor.execute(
      {
        id: 'p',
        ref: 'acme/api#7',
        action: 'comment',
        label: 'Comentar',
        reason: '',
        comment: 'listo',
      },
      { login: 'alice', link: LINK },
    )
    const [, request, actor] = (t.calls[0]?.args ?? []) as [string, { comment: string }, object]
    expect(request.comment).toBe(signedBy('listo', 'alice'))
    expect(request.comment).not.toContain('slack.com')
    expect(actor).not.toHaveProperty('link')
  })

  it('moves and changes labels through BoardMoves', async () => {
    const t = deps()
    await t.executor.execute(
      { id: 'p', kind: 'move', ref: 'acme/api#7', status: 'Build', label: 'Mover', reason: '' },
      { login: 'alice' },
    )
    await t.executor.execute(
      {
        id: 'p',
        kind: 'labels',
        ref: 'acme/api#7',
        remove: ['blocked'],
        label: 'Sacar',
        reason: '',
      },
      { login: 'alice' },
    )
    expect(t.calls.map((c) => [c.what, c.args[0], c.args[1]])).toEqual([
      ['move', 'acme/api#7', 'Build'],
      ['labels', 'acme/api#7', { remove: ['blocked'] }],
    ])
  })

  it('opens a new issue signed by the login and adds it to the board', async () => {
    const t = deps()
    const message = await t.executor.execute(
      {
        id: 'p',
        kind: 'issue',
        repo: 'acme/api',
        title: 'Login con SSO',
        body: 'Que alice pueda entrar con SSO.',
        label: 'Crear',
        reason: '',
        board: { project_id: 'acme', status: 'Todo' },
      },
      { login: 'alice' },
    )
    expect(message).toBe('acme/api#42 abierto y en Todo')
    const created = t.http.find((call) => call.path === '/repos/acme/api/issues')
    expect(created?.body).toMatchObject({
      title: 'Login con SSO',
      body: signedBy('Que alice pueda entrar con SSO.', 'alice'),
    })
    expect(t.calls[0]?.args[0]).toEqual({
      project_id: 'acme',
      status: 'Todo',
      issue: 'acme/api#42',
    })
  })

  it('knows the repo of each kind', () => {
    expect(
      repoOfProposal({ id: 'p', kind: 'add_to_board', issue: 'acme/web#3', label: '', reason: '' }),
    ).toMatchObject({ owner: 'acme', repo: 'web' })
    expect(() =>
      repoOfProposal({
        id: 'p',
        kind: 'issue',
        repo: 'nope',
        title: 't',
        body: 'b',
        label: '',
        reason: '',
      }),
    ).toThrow(/owner\/repo/)
  })
})
