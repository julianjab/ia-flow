import { describe, expect, it } from 'bun:test'
import { createEvent } from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { DelegateLimits } from './DelegateLimits.js'
import { assertCanRead, requesterOf } from './delegateAccess.js'

const USERS = { alice: { id: 'UALICE' }, bob: { id: 'UBOB' } }

describe('requesterOf', () => {
  it('is the person who wrote in Slack, by slack.users: a message or a comment through a thread', () => {
    expect(requesterOf(createEvent('slack.message', { author: 'UALICE' }), USERS)).toBe('alice')
    expect(
      requesterOf(
        createEvent('issue_comment', { slack: { author: 'UBOB', channel: 'C1' } }),
        USERS,
      ),
    ).toBe('bob')
  })

  it('nobody from a bot, an unknown person, or an event that did not come from Slack', () => {
    expect(
      requesterOf(createEvent('slack.message', { author: 'UALICE', authorIsBot: true }), USERS),
    ).toBeUndefined()
    expect(requesterOf(createEvent('slack.message', { author: 'UEVE' }), USERS)).toBeUndefined()
    expect(
      requesterOf(createEvent('issue_comment', { comment: { body: 'x' } }), USERS),
    ).toBeUndefined()
    expect(requesterOf(createEvent('item.status_changed', {}), USERS)).toBeUndefined()
  })
})

const PERMISSION = '/repos/acme/api/collaborators/alice/permission'

function client(route: () => Response) {
  return new GithubClient({
    auth: { getToken: async () => 'runner' },
    retry: { maxRetries: 0 },
    fetchImpl: (async (url: string) =>
      new URL(url).pathname === PERMISSION
        ? route()
        : new Response('{}', { status: 404 })) as never,
  })
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const target = { owner: 'acme', repo: 'api' }

describe('assertCanRead', () => {
  it('passes for any read level of that same login', async () => {
    for (const permission of ['read', 'triage', 'write', 'maintain', 'admin']) {
      await assertCanRead(
        client(() => json({ permission, user: { login: 'Alice' } })),
        target,
        'alice',
      )
    }
  })

  it('fails closed: not a collaborator, no access, another login, an error or the network', async () => {
    const cases: Array<[() => Response, RegExp]> = [
      [() => json({}, 404), /no puede leer/],
      [() => json({ permission: 'none', user: { login: 'alice' } }), /no puede leer/],
      [() => json({ permission: 'read', user: { login: 'bob' } }), /no puede leer/],
      [() => json({}, 403), /no pude consultar/],
      [() => json({}, 502), /no pude consultar/],
      [
        () => {
          throw new Error('ECONNRESET')
        },
        /no pude consultar/,
      ],
    ]
    for (const [route, error] of cases) {
      await expect(assertCanRead(client(route), target, 'alice')).rejects.toThrow(error)
    }
  })
})

describe('DelegateLimits', () => {
  it('caps globally, per caller, per person and per channel, and gives each place back once', () => {
    const limits = new DelegateLimits({ global: 3, perPerson: 2, perChannel: 2 })
    const a = limits.acquire('exec-1', 1, 'alice', 'C1')
    expect(typeof a).toBe('function')
    expect(limits.acquire('exec-1', 1, 'bob', 'C2')).toMatch(/ya tenés 1/)
    const b = limits.acquire('exec-2', 2, 'alice', 'C2')
    expect(limits.acquire('exec-3', 2, 'alice', 'C3')).toMatch(/alice ya tiene 2/)
    expect(typeof limits.acquire('exec-3', 2, 'bob', 'C1')).toBe('function')
    expect(limits.acquire('exec-4', 2, 'carol', 'C9')).toMatch(/en el runner/)
    if (typeof a === 'function') {
      a()
      a()
    }
    if (typeof b === 'function') b()
    expect(typeof limits.acquire('exec-5', 1, 'alice', 'C1')).toBe('function')
  })
})
