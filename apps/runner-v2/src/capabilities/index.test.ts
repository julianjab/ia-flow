import { describe, expect, it } from 'bun:test'
import { AgentDoc } from '@ia-flow/agent-engine-definitions'
import { BUILTIN_CAPABILITIES, builtinCapabilityAgents } from './index.js'

describe('the runner capabilities', () => {
  it('every builtin agent is a valid agent document', () => {
    for (const doc of builtinCapabilityAgents()) {
      const parsed = AgentDoc.safeParse(doc)
      expect(parsed.success ? 'ok' : `${doc.id}: ${parsed.error.message}`).toBe('ok')
    }
  })

  it('each default capability is fulfilled by one of its agents', () => {
    const ids = builtinCapabilityAgents().map((doc) => doc.id)
    expect(Object.keys(BUILTIN_CAPABILITIES).sort()).toEqual([
      'assistant',
      'branchName',
      'fileFocus',
      'whenText',
    ])
    for (const binding of Object.values(BUILTIN_CAPABILITIES)) expect(ids).toContain(binding.agent)
  })

  it('the assistant gets the improvement repos as options of its tools', () => {
    const [assistant] = builtinCapabilityAgents({ engine: 'o/engine', config: 'o/config' })
    expect(assistant?.actions).toContainEqual({
      action: 'assistant',
      options: { engine: 'o/engine', config: 'o/config' },
    })
  })

  it('the assistant reads Slack and posts only where the request came from', () => {
    const [assistant] = builtinCapabilityAgents()
    const actions = (assistant?.actions ?? []) as Array<string | { action: string }>
    const ids = actions.map((entry) => (typeof entry === 'string' ? entry : entry.action))
    expect(ids).toContain('slack_read_thread')
    expect(ids).toContain('slack_channel_history')
    // Sin `onlyOrigin` podría publicar en cualquier canal: el tope no puede faltar.
    expect(
      actions.filter((entry) => typeof entry !== 'string' && entry.action === 'slack_post_message'),
    ).toEqual([
      expect.objectContaining({
        action: 'slack_post_message',
        options: expect.objectContaining({ onlyOrigin: true }),
      }),
    ])
    expect(actions).not.toContain('slack_post_message')
  })
})
