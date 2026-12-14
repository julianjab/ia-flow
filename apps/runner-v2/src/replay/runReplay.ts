import { writeFileSync } from 'node:fs'
import type { MountedRunner } from '../boot.js'
import type { ReplayEvents } from '../cli.js'
import { replayEvents } from './replay.js'
import { formatReport } from './report.js'
import { openStoredEvents } from './storedEvents.js'

/** `--replay-events`: reproduce la copia de la base contra `mounted` y escribe el informe. Devuelve
 *  cuántas diferencias hubo (el código de salida del proceso). */
export async function runReplay(
  mounted: Pick<MountedRunner, 'engine' | 'pipelines' | 'routesOf'>,
  opts: ReplayEvents,
  log: (line: string) => void,
): Promise<number> {
  const stored = openStoredEvents(opts.db, {
    ...(opts.since ? { since: opts.since } : {}),
    ...(opts.limit ? { limit: opts.limit } : {}),
  })
  try {
    log(`${stored.events.length} evento(s) con payload en ${opts.db}`)
    const report = await replayEvents(
      {
        explain: (event) => mounted.engine.explain(event),
        pipelines: () => mounted.pipelines(),
        routesOf: (pipeline, agentId) => mounted.routesOf(pipeline, agentId),
      },
      stored.events,
      stored.trace,
    )
    console.log(formatReport(report, stored.withoutPayload))
    if (opts.json) {
      writeFileSync(
        opts.json,
        JSON.stringify({ ...report, withoutPayload: stored.withoutPayload }, null, 2),
      )
      log(`informe en ${opts.json}`)
    }
    return report.decisionDiffs.length + report.routeDiffs.length
  } finally {
    stored.close()
  }
}
