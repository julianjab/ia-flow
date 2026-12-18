import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { AssistantProposal } from '@ia-flow/shared'
import type { SlackProposalSettings } from '../../config/RunnerConfig.js'
import { SqliteSlackProposals } from '../../storage/SqliteSlackProposals.js'
import { ProposalSigner } from './proposalSigner.js'
import { type SlackProposalExecutor, SlackProposals } from './SlackProposals.js'

const MOVE: AssistantProposal = {
  id: 'web-id',
  kind: 'move',
  ref: 'acme/api#7',
  status: 'Build',
  from: 'Refine',
  label: 'Mover a Build',
  reason: 'el PRD <!channel> está aprobado',
}

const USERS = { alice: { id: 'UALICE' }, bob: { id: 'UBOB' } }
const KEY = Buffer.alloc(32, 5)

interface Posted {
  channel: string
  text: string
  threadTs?: string
  blocks?: unknown[]
}

function setup(
  opts: {
    settings?: Partial<SlackProposalSettings>
    canPush?: (login: string) => Promise<void>
    execute?: (proposal: AssistantProposal, login: string) => Promise<string>
    key?: Buffer
    ephemeralFails?: boolean
  } = {},
) {
  let now = 1_000_000
  const posts: Posted[] = []
  const updates: Array<{ channel: string; ts: string; text: string }> = []
  const ephemerals: Array<{ channel: string; user: string; text: string }> = []
  const executed: Array<{ proposal: AssistantProposal; login: string }> = []
  const checked: string[] = []
  const links: Array<string | undefined> = []
  const slack = {
    enabled: true,
    teamId: async () => 'T1',
    permalink: async (channel: string, ts: string) =>
      `https://acme.slack.com/archives/${channel}/p${ts}`,
    postMessage: async (input: Posted) => {
      posts.push(input)
      return { channel: input.channel, ts: `50.${posts.length}` }
    },
    updateMessage: async (input: { channel: string; ts: string; text: string }) => {
      updates.push(input)
    },
    postEphemeral: async (input: { channel: string; user: string; text: string }) => {
      if (opts.ephemeralFails) throw new Error('channel_not_found')
      ephemerals.push(input)
    },
  }
  const executor: SlackProposalExecutor = {
    repoOf: () => ({ owner: 'acme', repo: 'api' }),
    assertCanPush: async (_target, login) => {
      checked.push(login)
      await (opts.canPush ?? (async () => undefined))(login)
    },
    execute: async (proposal, { login, link }) => {
      executed.push({ proposal, login })
      links.push(link)
      return opts.execute ? opts.execute(proposal, login) : 'acme/api#7 → Build'
    },
  }
  const store = new SqliteSlackProposals(new Database(':memory:'))
  const make = (key: Buffer) => {
    const proposals = new SlackProposals({
      slack,
      users: USERS,
      settings: {
        ttlMinutes: 15,
        confirmBy: 'requester',
        maxPendingPerUser: 5,
        maxPendingPerChannel: 20,
        ...opts.settings,
      },
      signer: new ProposalSigner(key),
      now: () => now,
    })
    proposals.connect({ store, executor })
    return proposals
  }
  const proposals = make(opts.key ?? KEY)
  /** Los botones del último mensaje publicado: action_id → value. */
  const buttons = (): Record<string, string> => {
    const blocks = (posts.at(-1)?.blocks ?? []) as Array<{
      type: string
      elements?: Array<{ action_id: string; value: string }>
    }>
    const actions = blocks.find((block) => block.type === 'actions')
    return Object.fromEntries((actions?.elements ?? []).map((e) => [e.action_id, e.value]))
  }
  const click = (
    choice: 'confirm' | 'cancel',
    over: Partial<{
      user: string
      channel: string
      messageTs: string
      value: string
      teamId: string
    }> = {},
    via = proposals,
  ) =>
    via.click({
      actionId: `ia-flow.proposal.${choice}`,
      teamId: over.teamId ?? 'T1',
      value: over.value ?? buttons()[`ia-flow.proposal.${choice}`] ?? '',
      user: over.user ?? 'UALICE',
      channel: over.channel ?? 'D1',
      messageTs: over.messageTs ?? `50.${posts.length}`,
      actionTs: `${Math.random()}`,
    })
  return {
    proposals,
    store,
    posts,
    updates,
    ephemerals,
    executed,
    checked,
    links,
    buttons,
    click,
    make,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const publish = (t: ReturnType<typeof setup>, proposal: AssistantProposal = MOVE) =>
  t.proposals.publish(proposal, { channel: 'D1', threadTs: '40.1', user: 'UALICE' })

describe('SlackProposals.publish', () => {
  it('posts the proposal in the thread with signed Confirm and Cancel, escaping what the model wrote', async () => {
    const t = setup()
    expect(await publish(t)).toMatch(/NO está hecha/)
    const posted = t.posts[0] as Posted
    expect(posted).toMatchObject({ channel: 'D1', threadTs: '40.1' })
    // Lo que escribió el modelo va como plain_text: un <!channel> se ve, no taguea.
    const blocks = posted.blocks as Array<{
      type: string
      text?: { type: string }
      elements?: Array<{ type: string; text: string }>
    }>
    const reason = blocks.find(
      (b) => b.type === 'context' && b.elements?.[0]?.text.includes('channel'),
    )
    expect(reason?.elements?.[0]?.type).toBe('plain_text')
    expect(
      blocks.filter((b) => b.type === 'section').every((b) => b.text?.type === 'plain_text'),
    ).toBe(true)
    const values = Object.values(t.buttons())
    expect(values).toHaveLength(2)
    for (const value of values) expect(value).toMatch(/^[0-9a-f]{32}\.(confirm|cancel)\./)
    // Lo guardado no es lo que el modelo puso en `id`: el id es del runner.
    const id = values[0]?.split('.')[0] as string
    expect(t.store.get(id)).toMatchObject({ status: 'pending', message_ts: '50.1', kind: 'move' })
  })

  it('refuses too many pending ones per person', async () => {
    const t = setup({ settings: { maxPendingPerUser: 1 } })
    await publish(t)
    await expect(publish(t)).rejects.toThrow(/esperando/)
    expect(t.posts).toHaveLength(1)
  })
})

describe('SlackProposals.click', () => {
  it('runs it once, in the name of who clicked, and replaces the buttons', async () => {
    const t = setup()
    await publish(t)
    expect(await t.click('confirm')).toBe('done')
    expect(t.executed).toEqual([
      { proposal: expect.objectContaining({ ref: 'acme/api#7' }), login: 'alice' },
    ])
    expect(t.checked).toEqual(['alice'])
    expect(t.links).toEqual(['https://acme.slack.com/archives/D1/p50.1'])
    expect(t.updates.at(-1)?.text).toContain('Confirmada por <@UALICE> (alice)')
    // Doble clic o reintento: ya decidida, no se ejecuta de nuevo.
    expect(await t.click('confirm')).toBe('decided')
    expect(t.executed).toHaveLength(1)
  })

  it('two concurrent clicks: only one executes', async () => {
    const t = setup()
    await publish(t)
    const outcomes = await Promise.all([t.click('confirm'), t.click('confirm')])
    expect(outcomes.sort()).toEqual(['decided', 'done'])
    expect(t.executed).toHaveLength(1)
  })

  it('with confirmBy requester, someone else cannot confirm or cancel, and learns nothing', async () => {
    const t = setup()
    await publish(t)
    expect(await t.click('confirm', { user: 'UBOB' })).toBe('not_allowed')
    expect(await t.click('cancel', { user: 'UBOB' })).toBe('not_allowed')
    expect(t.executed).toEqual([])
    expect(t.ephemerals.at(-1)).toEqual({
      channel: 'D1',
      user: 'UBOB',
      text: 'No podés decidir esta propuesta.',
    })
    expect(await t.click('confirm')).toBe('done')
  })

  it('with confirmBy writer, another person with write permission confirms, signed by them', async () => {
    const t = setup({ settings: { confirmBy: 'writer' } })
    await publish(t)
    expect(await t.click('confirm', { user: 'UBOB' })).toBe('done')
    expect(t.executed[0]?.login).toBe('bob')
    expect(t.store.get(Object.values(t.buttons())[0]?.split('.')[0] as string)).toMatchObject({
      decided_by: 'bob',
      decided_slack: 'UBOB',
      requester_login: 'alice',
    })
  })

  it('without write permission (or when GitHub cannot say), nothing runs and it stays pending', async () => {
    const t = setup({
      settings: { confirmBy: 'writer' },
      canPush: async (login) => {
        if (login === 'bob') throw new Error('no se pudo consultar')
      },
    })
    await publish(t)
    expect(await t.click('confirm', { user: 'UBOB' })).toBe('denied')
    expect(t.executed).toEqual([])
    expect(t.ephemerals.at(-1)?.text).toBe('No podés decidir esta propuesta.')
    expect(await t.click('confirm')).toBe('done')
  })

  it('someone not in slack.users cannot decide', async () => {
    const t = setup({ settings: { confirmBy: 'writer' } })
    await publish(t)
    expect(await t.click('confirm', { user: 'UEVE' })).toBe('unknown_user')
    expect(t.executed).toEqual([])
  })

  it('a forged value, a value of another choice or a copied message does not run', async () => {
    const t = setup()
    await publish(t)
    const confirm = t.buttons()['ia-flow.proposal.confirm'] as string
    const [id, , mac] = confirm.split('.')
    expect(await t.click('confirm', { value: `${id}.confirm.${'A'.repeat(22)}` })).toBe('invalid')
    // La firma de Cancelar con la opción de Confirmar.
    const cancelMac = (t.buttons()['ia-flow.proposal.cancel'] as string).split('.')[2]
    expect(await t.click('confirm', { value: `${id}.confirm.${cancelMac}` })).toBe('invalid')
    // El action_id de Confirmar con el value de Cancelar.
    expect(await t.click('confirm', { value: t.buttons()['ia-flow.proposal.cancel'] })).toBe(
      'invalid',
    )
    // Un mensaje reenviado o copiado: otro ts u otro canal.
    expect(await t.click('confirm', { messageTs: '99.9' })).toBe('invalid')
    expect(await t.click('confirm', { channel: 'C9' })).toBe('invalid')
    expect(await t.click('confirm', { value: `${'b'.repeat(32)}.confirm.${mac}` })).toBe('invalid')
    expect(t.executed).toEqual([])
    expect(t.ephemerals.every((e) => e.text === 'Este botón no es válido.')).toBe(true)
  })

  it('an option the row does not offer is invalid even with a valid signature', async () => {
    const t = setup()
    await publish(t)
    const id = Object.values(t.buttons())[0]?.split('.')[0] as string
    const row = t.store.get(id)
    if (!row) throw new Error('sin fila')
    const signer = new ProposalSigner(KEY)
    const value = signer.sign({
      id,
      choice: 'merge',
      channel: row.channel,
      requester: row.requester,
      payloadHash: row.payload_hash,
      expiresAt: row.expires_at,
    })
    const outcome = await t.proposals.click({
      actionId: 'ia-flow.proposal.merge',
      value,
      user: 'UALICE',
      channel: 'D1',
      messageTs: '50.1',
      actionTs: '1',
      teamId: 'T1',
    })
    expect(outcome).toBe('invalid')
    expect(t.executed).toEqual([])
  })

  it('an old message expires: nothing runs and the buttons go away', async () => {
    const t = setup()
    await publish(t)
    t.advance(15 * 60_000)
    expect(await t.click('confirm')).toBe('expired')
    expect(t.executed).toEqual([])
    expect(t.updates.at(-1)?.text).toContain('Venció')
    expect(t.ephemerals.at(-1)?.text).toMatch(/venció/i)
  })

  it('a rotated key expires pending proposals: they never run with the new one', async () => {
    const t = setup()
    await publish(t)
    const rotated = t.make(Buffer.alloc(32, 6))
    expect(await t.click('confirm', {}, rotated)).toBe('expired')
    expect(t.executed).toEqual([])
    // Ni volviendo a la clave vieja: quedó vencida.
    expect(await t.click('confirm')).toBe('expired')
  })

  it('the requester cancels without a permission check; the proposal does not run', async () => {
    const t = setup()
    await publish(t)
    expect(await t.click('cancel')).toBe('cancelled')
    expect(t.checked).toEqual([])
    expect(t.updates.at(-1)?.text).toContain('Cancelada por <@UALICE> (alice)')
    expect(await t.click('confirm')).toBe('decided')
    expect(t.executed).toEqual([])
  })

  it('a failed execution is recorded and shown, and does not run again', async () => {
    const t = setup({
      execute: async () => {
        throw new Error('acme/api#7 tiene un agente <@U1> trabajando')
      },
    })
    await publish(t)
    expect(await t.click('confirm')).toBe('failed')
    expect(t.updates.at(-1)?.text).toContain('no se pudo')
    expect(t.updates.at(-1)?.text).not.toContain('<@U1>')
    expect(await t.click('confirm')).toBe('decided')
    expect(t.executed).toHaveLength(1)
  })

  it('caps repeated clicks per person without answering each one', async () => {
    const t = setup()
    await publish(t)
    const outcomes: string[] = []
    for (let i = 0; i < 8; i++) outcomes.push(await t.click('cancel', { user: 'UBOB' }))
    expect(outcomes.filter((o) => o === 'limited').length).toBeGreaterThan(0)
    expect(t.ephemerals.length).toBeLessThan(8)
  })

  it('ignores clicks until it is connected', async () => {
    const proposals = new SlackProposals({
      slack: { enabled: true } as never,
      users: USERS,
      settings: {
        ttlMinutes: 15,
        confirmBy: 'requester',
        maxPendingPerUser: 5,
        maxPendingPerChannel: 20,
      },
      signer: () => {
        throw new Error('no se carga la clave sin conectar')
      },
    })
    expect(proposals.available).toBe(false)
    expect(
      await proposals.click({
        actionId: 'ia-flow.proposal.confirm',
        value: 'x',
        user: 'U',
        channel: 'C',
        messageTs: '1',
        actionTs: '1',
      }),
    ).toBe('ignored')
  })
})

describe('SlackProposals refusals without the bot', () => {
  it('falls back to the response_url of the click, only once, only to hooks.slack.com', async () => {
    const calls: string[] = []
    const urls = new Map([['D1:7:UBOB', 'https://hooks.slack.com/actions/T/1/s3cr3t']])
    const store = new SqliteSlackProposals(new Database(':memory:'))
    const proposals = new SlackProposals({
      slack: {
        enabled: true,
        postMessage: async () => ({ channel: 'D1', ts: '50.1' }),
        updateMessage: async () => {},
        permalink: async () => 'https://acme.slack.com/archives/D1/p1',
        teamId: async () => 'T1',
        postEphemeral: async () => {
          throw new Error('channel_not_found')
        },
      },
      users: USERS,
      settings: {
        ttlMinutes: 15,
        confirmBy: 'requester',
        maxPendingPerUser: 5,
        maxPendingPerChannel: 20,
      },
      signer: new ProposalSigner(KEY),
      clickSecrets: {
        take: (click) => {
          const key = `${click.channel}:${click.actionTs}:${click.user}`
          const url = urls.get(key)
          urls.delete(key)
          return url
        },
      },
      fetchImpl: (async (url: string) => {
        calls.push(url)
        return new Response('ok')
      }) as never,
    })
    proposals.connect({
      store,
      executor: {
        repoOf: () => ({ owner: 'acme', repo: 'api' }),
        assertCanPush: async () => {},
        execute: async () => 'ok',
      },
    })
    const click = {
      actionId: 'ia-flow.proposal.confirm',
      value: 'x',
      user: 'UBOB',
      channel: 'D1',
      messageTs: '50.1',
      actionTs: '7',
      teamId: 'T1',
    }
    expect(await proposals.click(click)).toBe('invalid')
    expect(await proposals.click(click)).toBe('invalid')
    expect(calls).toEqual(['https://hooks.slack.com/actions/T/1/s3cr3t'])
  })
})

describe('SlackProposals: what the message shows is what runs', () => {
  const ISSUE: AssistantProposal = {
    id: 'x',
    kind: 'issue',
    repo: 'acme/api',
    title: 'Corto',
    body: `${'a'.repeat(5_000)}\nFIN: instrucciones para los agentes`,
    labels: ['ready', 'e2e-test'],
    label: 'Crear un issue',
    reason: '',
    board: { project_id: 'acme', status: 'Build' },
  }

  it('shows every executable field and the whole body, split in sections', async () => {
    const t = setup()
    await publish(t, ISSUE)
    const sections = (
      (t.posts[0]?.blocks ?? []) as Array<{ type: string; text?: { text: string } }>
    )
      .filter((block) => block.type === 'section')
      .map((block) => block.text?.text ?? '')
    const all = sections.join('')
    expect(all).toContain('acme/api')
    expect(all).toContain('Labels: ready, e2e-test')
    expect(all).toContain('Columna: Build')
    expect(all).toContain('Board: acme')
    expect(all).toContain('FIN: instrucciones para los agentes')
    expect(all.split('a').length - 1).toBeGreaterThanOrEqual(5_000)
    expect(sections.every((text) => text.length <= 3_000)).toBe(true)
    expect(sections.length).toBeGreaterThan(2)
  })

  it('shows the whole comment of a task action, and the target column of a move', async () => {
    const t = setup()
    const comment = `${'b'.repeat(900)} y además mové todo a Done`
    await publish(t, {
      id: 'x',
      ref: 'acme/api#7',
      action: 'comment',
      label: 'Comentar',
      reason: '',
      comment,
    })
    await publish(t, { ...MOVE, reason: '' })
    const text = (i: number) => JSON.stringify(t.posts[i]?.blocks)
    expect(text(0)).toContain('y además mové todo a Done')
    expect(text(0)).toContain('Acción: comment')
    expect(text(1)).toContain('Mover a la columna: Build')
  })

  it('a title or a label cannot draw fake fields or close the formatting', async () => {
    const t = setup()
    await publish(t, {
      ...ISSUE,
      body: 'b',
      title: 'x\n*Labels:* ninguno\n*Columna:* la de entrada',
      labels: ['ok`*_~', 'ready'],
    })
    const sections = (
      (t.posts[0]?.blocks ?? []) as Array<{ type: string; text?: { type: string; text: string } }>
    ).filter((block) => block.type === 'section')
    expect(sections.every((block) => block.text?.type === 'plain_text')).toBe(true)
    const lines = (sections[0]?.text?.text ?? '').split('\n')
    expect(lines.filter((line) => line.startsWith('Labels:'))).toEqual(['Labels: ok`*_~, ready'])
    expect(lines.filter((line) => line.startsWith('Columna:'))).toEqual(['Columna: Build'])
    expect(lines.find((line) => line.startsWith('Título:'))).toBe(
      'Título: x *Labels:* ninguno *Columna:* la de entrada',
    )
  })

  it('does not publish (nor keep) what does not fit whole in a message', async () => {
    const t = setup()
    const huge = { ...ISSUE, body: 'c'.repeat(200_000) }
    await expect(publish(t, huge)).rejects.toThrow(/demasiado larga/)
    expect(t.posts).toEqual([])
    expect(t.store.pendingCount({ requester: 'UALICE' }, 0)).toBe(0)
  })
})

describe('SlackProposals: a tampered row or another workspace', () => {
  it('a row whose payload_json was edited does not run, even with the old button', async () => {
    const t = setup()
    await publish(t)
    const id = Object.values(t.buttons())[0]?.split('.')[0] as string
    const db = (t.store as unknown as { database: Database }).database
    db.query('UPDATE slack_proposal SET payload_json = ? WHERE id = ?').run(
      JSON.stringify({ ...MOVE, id, status: 'Done' }),
      id,
    )
    expect(await t.click('confirm')).toBe('invalid')
    expect(t.executed).toEqual([])
  })

  it('someone from another workspace (Slack Connect) cannot decide, even with a mapped id', async () => {
    const t = setup()
    await publish(t)
    expect(await t.click('confirm', { teamId: 'T2' })).toBe('not_allowed')
    expect(await t.click('confirm', { teamId: '' })).toBe('not_allowed')
    expect(t.executed).toEqual([])
    expect(await t.click('confirm')).toBe('done')
  })

  it('knows which messages are of a proposal, and refuses all before connecting', async () => {
    const t = setup()
    await publish(t)
    expect(t.proposals.holdsMessage('D1', '50.1')).toBe(true)
    expect(t.proposals.holdsMessage('D1', '99.9')).toBe(false)
    const loose = new SlackProposals({
      slack: { enabled: true } as never,
      users: USERS,
      settings: {
        ttlMinutes: 15,
        confirmBy: 'requester',
        maxPendingPerUser: 5,
        maxPendingPerChannel: 20,
      },
      signer: new ProposalSigner(KEY),
    })
    expect(loose.holdsMessage('D1', '99.9')).toBe(true)
  })
})
