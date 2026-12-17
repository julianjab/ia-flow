import type { TraceRecord } from '@ia-flow/telemetry'
import { describe, expect, it } from 'vitest'
import { openNodeSqlite } from '../node.js'
import { SqliteActivityReader } from '../SqliteActivityReader.js'
import type { SqliteDatabase } from '../SqliteDatabase.js'
import { SqliteExecutionRepository } from '../SqliteExecutionRepository.js'
import { SqliteTraceJournal } from '../SqliteTraceJournal.js'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-16T00:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString()

/** Una base que anota cada sentencia que se prepara: lo que corre la poda, para mirar su plan. */
function recording(db: SqliteDatabase) {
  const prepared: string[] = []
  const wrapped: SqliteDatabase = {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => {
      prepared.push(sql)
      return db.prepare(sql)
    },
    close: () => db.close(),
  }
  return { wrapped, prepared }
}

const span = (executionId: string, startTime: string): TraceRecord => ({
  kind: 'span',
  phase: 'end',
  name: 'tool fs_read',
  traceId: 't',
  spanId: 's',
  startTime,
  attributes: {},
  executionId,
  origin: 'runner',
})

function setup() {
  const db = openNodeSqlite(':memory:')
  const reader = new SqliteActivityReader(db)
  const traces = new SqliteTraceJournal({ database: db })
  const repository = new SqliteExecutionRepository({ database: db })
  return { db, reader, traces, repository }
}

const count = (db: SqliteDatabase, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

describe('SqliteActivityReader.pruneSteps', () => {
  it('ninguna sentencia de la poda recorre la traza ni los eventos', () => {
    const { db } = setup()
    const { wrapped, prepared } = recording(db)
    const traces = new SqliteTraceJournal({ database: db })
    for (let i = 0; i < 20; i++) traces.write(span('closed', daysAgo(20 - i)))
    const recorded = new SqliteActivityReader(wrapped)
    recorded.prune(daysAgo(14), 3)
    for (const _step of recorded.clearSkippedPayloads(daysAgo(3), { batch: 3 })) {
      // un lote por paso
    }

    const touched = new Set(prepared.filter((sql) => /execution_trace|event_log/.test(sql)))
    expect(touched.size).toBeGreaterThan(3)
    for (const sql of touched) {
      const params = (sql.match(/\$\w+/g) ?? []).reduce<Record<string, unknown>>(
        (all, name) =>
          Object.assign(all, {
            [name]:
              name === '$cutoff' ? daysAgo(14) : name === '$at' ? '' : name === '$ids' ? '[]' : 1,
          }),
        {},
      )
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(params) as { detail: string }[])
        .map((row) => row.detail)
        .join(' | ')
      // Cualquier SCAN es un recorrido entero, también `USING COVERING INDEX`.
      expect(plan, sql).not.toMatch(/SCAN (execution_trace|event_log)\b/)
    }
  })

  it('borra por lotes, cada uno en su paso, hasta el primer span que no venció', () => {
    const { db, reader, traces } = setup()
    for (let i = 0; i < 20; i++) traces.write(span('closed', daysAgo(20 - i)))
    const steps = [...reader.pruneSteps(daysAgo(14), 2)].filter((step) => step.traces > 0)
    // Del día 20 al 15 (6 spans), de a 2.
    expect(steps.map((step) => step.traces)).toEqual([2, 2, 2])
    expect(count(db, 'execution_trace')).toBe(14)
  })

  it('sin nada vencido no borra nada, y una base vacía tampoco falla', () => {
    const { db, reader, traces } = setup()
    expect(reader.prune(daysAgo(14))).toEqual({ events: 0, traces: 0, executions: 0 })
    traces.write(span('closed', daysAgo(1)))
    expect(reader.prune(daysAgo(14))).toEqual({ events: 0, traces: 0, executions: 0 })
    expect(count(db, 'execution_trace')).toBe(1)
  })

  it('la traza de una ejecución viva no se toca, por vieja que sea', () => {
    const { db, reader, traces, repository } = setup()
    repository.save({
      id: 'live',
      key: '["live"]',
      pipelineId: 'p',
      status: 'paused',
      startedAt: daysAgo(30),
      waitedMs: 0,
      pause: { pauseId: 'p', branches: [] },
      checkpoint: {
        pipelineId: 'p',
        pauseId: 'p',
        resumeAt: 0,
        steps: {},
        shape: 'x',
        savedAt: daysAgo(30),
      },
    } as never)
    for (let i = 0; i < 5; i++) traces.write(span('live', daysAgo(30)))
    traces.write(span('closed', daysAgo(30)))
    expect(reader.prune(daysAgo(14), 2).traces).toBe(1)
    expect(count(db, 'execution_trace')).toBe(5)
  })

  it('con huecos en seq y un start_time que no crece parejo, el corte cae donde debe', () => {
    const { db, reader, traces } = setup()
    const times = [20, 19, 18, 17, 16, 15, 10, 9, 8].map(daysAgo)
    for (const time of times) traces.write(span('closed', time))
    // Huecos: lo que ya borró una poda anterior.
    db.prepare('DELETE FROM execution_trace WHERE seq IN (2, 4)').run()
    // Un span largo anotado al cerrarse: empezó antes que el anterior.
    traces.write(span('closed', daysAgo(11)))
    expect(reader.prune(daysAgo(14), 2).traces).toBe(4)
    const left = db.prepare('SELECT start_time AS t FROM execution_trace ORDER BY seq').all() as {
      t: string
    }[]
    expect(left.map((row) => row.t)).toEqual([10, 9, 8, 11].map(daysAgo))
  })

  it('la traza con su propio corte: los eventos y las ejecuciones siguen con el suyo', () => {
    const { db, reader, traces } = setup()
    traces.write(span('closed', daysAgo(5)))
    db.prepare(
      `INSERT INTO event_log (id, type, occurred_at, depth, summary_json, outcome, decisions_json, recorded_at)
       VALUES ('e', 'x', $at, 0, '{}', 'skipped', '[]', $at)`,
    ).run({ $at: daysAgo(5) })
    expect(reader.prune({ events: daysAgo(14), traces: daysAgo(3) })).toEqual({
      events: 0,
      traces: 1,
      executions: 0,
    })
    expect(count(db, 'event_log')).toBe(1)
  })

  it('vacuumSteps: con auto_vacuum INCREMENTAL devuelve las páginas libres de a lotes; sin él, nada', () => {
    const fill = (db: SqliteDatabase) => {
      const traces = new SqliteTraceJournal({ database: db })
      const big = { 'ia.tool.input': 'x'.repeat(2_000) }
      for (let i = 0; i < 400; i++)
        traces.write({ ...span('closed', daysAgo(20)), attributes: big })
    }
    const free = (db: SqliteDatabase) =>
      (db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count

    const incremental = openNodeSqlite(':memory:')
    incremental.exec('PRAGMA auto_vacuum = INCREMENTAL')
    const reader = new SqliteActivityReader(incremental)
    fill(incremental)
    reader.prune(daysAgo(14))
    const before = free(incremental)
    expect(before).toBeGreaterThan(50)
    const steps = [...reader.vacuumSteps(50)]
    expect(steps.length).toBeGreaterThan(1)
    expect(steps.every((step) => step.freed > 0 && step.freed <= 50)).toBe(true)
    expect(free(incremental)).toBe(0)

    const plain = openNodeSqlite(':memory:')
    const plainReader = new SqliteActivityReader(plain)
    fill(plain)
    plainReader.prune(daysAgo(14))
    expect(free(plain)).toBeGreaterThan(0)
    expect([...plainReader.vacuumSteps(50)]).toEqual([])
  })

  it('clearSkippedPayloads: vacía el payload de los skipped e ignored viejos, por lotes; deja el resto', () => {
    const { db, reader } = setup()
    const insert = db.prepare(
      `INSERT INTO event_log (id, type, occurred_at, depth, summary_json, payload_json, outcome, decisions_json, recorded_at)
       VALUES ($id, 'issue_comment', $at, 1, '{}', '{"body":"x"}', $outcome, '[]', $at)`,
    )
    for (let i = 0; i < 5; i++)
      insert.run({ $id: `viejo-${i}`, $at: daysAgo(10 - i), $outcome: 'skipped' })
    insert.run({ $id: 'ignorado', $at: daysAgo(9), $outcome: 'ignored' })
    insert.run({ $id: 'despachado', $at: daysAgo(9), $outcome: 'dispatched' })
    insert.run({ $id: 'reciente', $at: daysAgo(1), $outcome: 'skipped' })

    // Ventanas de 2 eventos (de cualquier resultado), en orden: [v0, v1] [ignorado, despachado]
    // [v2, v3] [v4].
    const steps = [...reader.clearSkippedPayloads(daysAgo(3), { batch: 2 })]
    expect(steps.map((step) => step.payloads)).toEqual([2, 1, 2, 1])
    const kept = db
      .prepare('SELECT id FROM event_log WHERE payload_json IS NOT NULL ORDER BY id')
      .all() as { id: string }[]
    expect(kept.map((row) => row.id)).toEqual(['despachado', 'reciente'])
    // El evento sigue: su tipo y su resultado.
    expect(count(db, 'event_log')).toBe(8)
  })

  it('un span nuevo con un start_time de 1970 no corre el corte: la traza reciente queda', () => {
    const { db, reader, traces } = setup()
    for (const days of [20, 19, 18]) traces.write(span('closed', daysAgo(days)))
    traces.write(span('closed', daysAgo(5)))
    // Un timestamp que faltó (otlpIngest lo deja en 1970), en el medio de lo reciente: en el seq 5,
    // donde cae la primera mitad de la búsqueda binaria.
    traces.write(span('closed', new Date(0).toISOString()))
    for (const days of [4, 3, 2, 1]) traces.write(span('closed', daysAgo(days)))
    reader.prune(daysAgo(14), 2)
    const left = db.prepare('SELECT start_time AS t FROM execution_trace ORDER BY seq').all() as {
      t: string
    }[]
    // Lo viejo de verdad se fue; lo reciente quedó entero, aunque el de 1970 desordene el corte.
    expect(left.map((row) => row.t)).not.toContain(daysAgo(20))
    for (const days of [5, 4, 3, 2, 1]) expect(left.map((row) => row.t)).toContain(daysAgo(days))
  })

  it('la traza salta de lo que existe a lo que existe: los huecos no cuestan un lote', () => {
    const { db, reader, traces, repository } = setup()
    repository.save({
      id: 'live',
      key: '["live"]',
      pipelineId: 'p',
      status: 'paused',
      startedAt: daysAgo(30),
      waitedMs: 0,
      pause: { pauseId: 'p', branches: [] },
      checkpoint: {
        pipelineId: 'p',
        pauseId: 'p',
        resumeAt: 0,
        steps: {},
        shape: 'x',
        savedAt: daysAgo(30),
      },
    } as never)
    traces.write(span('live', daysAgo(30)))
    for (let i = 0; i < 100; i++) traces.write(span('closed', daysAgo(20)))
    // Un hueco grande: lo que ya se podó.
    db.prepare('DELETE FROM execution_trace WHERE seq BETWEEN 2 AND 98').run()
    for (let i = 0; i < 3; i++) traces.write(span('closed', daysAgo(1)))
    const steps = [...reader.pruneSteps(daysAgo(14), 2)].filter(
      (step) => 'traces' in step && step.events === 0 && step.executions === 0,
    )
    // Sin saltar, eran ~50 lotes por el hueco; saltando: el de la viva y los dos que quedan.
    expect(steps.length).toBeLessThanOrEqual(3)
    expect(count(db, 'execution_trace')).toBe(4)
  })

  it('clearSkippedPayloads sigue desde su cursor: una segunda corrida no vuelve a mirar lo ya visto', () => {
    const { db, reader } = setup()
    const insert = db.prepare(
      `INSERT INTO event_log (id, type, occurred_at, depth, summary_json, payload_json, outcome, decisions_json, recorded_at)
       VALUES ($id, 'issue_comment', $at, 1, '{}', '{"body":"x"}', $outcome, '[]', $at)`,
    )
    // Empates en occurred_at: el cursor (occurred_at, rowid) no los pierde.
    for (let i = 0; i < 5; i++) insert.run({ $id: `a-${i}`, $at: daysAgo(10), $outcome: 'skipped' })
    for (let i = 0; i < 3; i++)
      insert.run({ $id: `d-${i}`, $at: daysAgo(9), $outcome: 'dispatched' })
    const first = [...reader.clearSkippedPayloads(daysAgo(3), { batch: 2 })]
    expect(first.reduce((sum, step) => sum + step.payloads, 0)).toBe(5)
    const cursor = first[first.length - 1]?.cursor
    expect(cursor?.at).toBe(daysAgo(9))
    // Lo nuevo después del cursor sí entra; lo de antes ya no se mira.
    insert.run({ $id: 'nuevo', $at: daysAgo(8), $outcome: 'skipped' })
    const second = [
      ...reader.clearSkippedPayloads(daysAgo(3), { batch: 2, ...(cursor ? { from: cursor } : {}) }),
    ]
    expect(second.map((step) => step.payloads)).toEqual([1])
  })
})
