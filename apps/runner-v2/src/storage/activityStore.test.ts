import { describe, expect, it } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEvent } from '@ia-flow/agent-engine'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { openActivityStore } from './activityStore.js'

const DAY = 86_400_000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString()

function storeWith(inbox: string) {
  const dir = mkdtempSync(join(tmpdir(), 'ia-flow-activity-'))
  writeFileSync(join(dir, 'runner.yaml'), `retrospective: { enabled: false }\ninbox: ${inbox}\n`)
  const store = openActivityStore(loadRunnerConfig(dir), ':memory:')
  store.writeTrace({
    kind: 'span',
    phase: 'end',
    name: 'tool fs_read',
    traceId: 't',
    spanId: 's',
    startTime: daysAgo(5),
    attributes: {},
    executionId: 'closed',
    origin: 'runner',
  })
  store.dispatchJournal.record({
    event: createEvent('issue_comment', {}, { scope: { issue: 'o/r#1' }, occurredAt: daysAgo(5) }),
    decisions: [],
    outcome: 'skipped',
  })
  return store
}

const prune = (store: ReturnType<typeof storeWith>) => {
  for (const _step of store.pruneSteps()) {
    // un lote por paso
  }
}

describe('openActivityStore — la poda', () => {
  it('traceRetentionDays poda la traza con su propio corte, y los eventos siguen con retentionDays', () => {
    const store = storeWith('{ retentionDays: 14, traceRetentionDays: 3 }')
    prune(store)
    expect(store.activity.trace('closed')).toEqual([])
    expect(store.activity.recentEvents(10)).toHaveLength(1)
    store.close()
  })

  it('sin traceRetentionDays, la traza vale retentionDays: no se borra nada nuevo', () => {
    const store = storeWith('{ retentionDays: 14 }')
    prune(store)
    expect(store.activity.trace('closed')).toHaveLength(1)
    expect(store.activity.recentEvents(10)).toHaveLength(1)
    store.close()
  })
})
