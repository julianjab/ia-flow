import { describe, expect, it } from 'vitest'
import { conversationalAgents } from '../conversational.js'

const located = <T>(doc: T) => ({ path: 'mem', doc })

describe('conversationalAgents', () => {
  it('finds the agents a Slack pipeline uses at any depth, and the ones named in capabilities', () => {
    const found = conversationalAgents({
      source: located({ id: 'acme', capabilities: { assistant: { agent: 'helper' } } } as never),
      pipelines: [
        located({
          id: 'slack',
          on: ['slack.message', 'issue_comment'],
          do: [
            { agent: 'codi' },
            { parallel: [{ agent: 'a' }, { choose: [{ agent: 'b' }, { agent: 'c' }] }], id: 'g' },
          ],
          onError: [{ agent: 'fixer' }],
        } as never),
        located({
          id: 'build',
          on: ['item.status_changed'],
          do: [{ agent: 'implementer' }],
        } as never),
      ],
    })
    expect([...found.keys()].sort()).toEqual(['a', 'b', 'c', 'codi', 'fixer', 'helper'])
    expect(found.get('codi')).toEqual(['la pipeline slack (on: slack.message)'])
    expect(found.get('helper')).toEqual(['capabilities de la fuente'])
    expect(found.has('implementer')).toBe(false)
  })
})
