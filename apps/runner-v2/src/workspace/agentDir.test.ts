import { describe, expect, it } from 'bun:test'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { defaultWorkspaceRoot } from '../config/runnerHome.js'
import { agentDirFor, scratchRoot } from './agentDir.js'

const ctx = (payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent('e', payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

describe('agentDirFor', () => {
  const made: string[] = []
  const dir = agentDirFor({ dirFor: async () => '/worktree' }, '/scratch', async (d) => {
    made.push(d)
  })

  it('con task, repo y branch: el worktree de la task', async () => {
    const task = { owner: 'o', repo: 'r', number: 1, task: { id: 't', branch: 'b' } }
    expect(await dir(ctx(task))).toBe('/worktree')
  })

  it('sin task (un crudo del lienzo): una carpeta propia de la corrida', async () => {
    const event = ctx({ lead_id: 1 })
    const path = await dir(event)
    expect(path).toBe(`/scratch/${event.event.id.replace(/[^\w.-]/g, '_')}`)
    expect(made).toContain(path)
  })
})

describe('scratchRoot', () => {
  it('bajo WORKSPACE_DIR, o bajo la raíz de workspaces de IA_FLOW_HOME', () => {
    expect(scratchRoot('/w')).toBe('/w/scratch')
    expect(scratchRoot(undefined)).toBe(`${defaultWorkspaceRoot()}/scratch`)
  })
})
