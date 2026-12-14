import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEvent } from '@ia-flow/agent-engine'
import { SqliteDispatchJournal } from '@ia-flow/agent-engine-datasource-sqlite'
import { openStoredEvents } from './storedEvents.js'

describe('openStoredEvents', () => {
  it('lee de una copia, sólo lectura, los eventos con payload en orden de ocurrencia', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'ia-flow-replay-')), 'runner.sqlite')
    const database = new Database(path, { create: true })
    const journal = new SqliteDispatchJournal({ database })
    const raw = createEvent(
      'github.issues',
      { action: 'labeled' },
      { occurredAt: '2026-01-01T00:00:00Z' },
    )
    const later = createEvent(
      'issue.labeled',
      { label: 'b' },
      {
        depth: 1,
        occurredAt: '2026-01-01T00:02:00Z',
        scope: { issue: 'acme/api#2' },
      },
    )
    const earlier = createEvent(
      'issue.status_changed',
      { to: 'Build' },
      {
        depth: 1,
        occurredAt: '2026-01-01T00:01:00Z',
        scope: { issue: 'acme/api#1' },
      },
    )
    for (const event of [raw, later, earlier]) {
      journal.record({
        event,
        outcome: 'dispatched',
        decisions: [{ pipelineId: 'p', sourceId: 's', verdict: 'ran' }],
      })
    }
    database.close()

    const stored = openStoredEvents(path)
    try {
      expect(stored.withoutPayload).toBe(1)
      expect(stored.events.map((e) => [e.type, e.taskRef])).toEqual([
        ['issue.status_changed', 'acme/api#1'],
        ['issue.labeled', 'acme/api#2'],
      ])
      expect(stored.events[0]?.payload).toEqual({ to: 'Build' })
      expect(stored.events[0]?.decisions).toEqual([
        { pipelineId: 'p', sourceId: 's', verdict: 'ran' },
      ])
      expect(stored.trace('nope')).toEqual([])
    } finally {
      stored.close()
    }
    expect(openStoredEvents(path, { since: '2026-01-01T00:01:30Z' }).events).toHaveLength(1)
  })

  it('una ruta que no existe lo dice', () => {
    expect(() => openStoredEvents('/nope/runner.sqlite')).toThrow(/no existe esa base/)
  })
})
