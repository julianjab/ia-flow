/**
 * El webhook genérico (`/hooks/:installation/:fuente`) armado sobre el engine: cada fuente recibe
 * hasta 60 por minuto (ráfagas de 30), y lo que llega se despacha como cualquier crudo (el engine
 * deduplica por su id) y se guarda como muestra, salvo un reenvío: un «duplicate» no es una muestra
 * nueva. Sin instalación de la App no hay fuentes.
 */
import type { DomainEvent, Engine } from '@ia-flow/agent-engine'
import { describeError } from '@ia-flow/telemetry'
import type { HookSources } from './HookSources.js'
import { hookHandler } from './hookHandler.js'
import { TokenBucket } from './TokenBucket.js'

export interface MountHooksOptions {
  /** La instalación de la App con la que corre el runner; sin una válida, nada. */
  installation: number
  engine: Pick<Engine, 'dispatch'>
  sources: () => HookSources
  sample: (event: DomainEvent<any>) => void
  log: (line: string) => void
}

export function mountHooks(options: MountHooksOptions) {
  const { installation, engine, sources, sample, log } = options
  if (!Number.isInteger(installation) || installation <= 0) return undefined
  return hookHandler({
    installation,
    sources: {
      get: (name) => sources().get(name),
      secretOf: (name) => sources().secretOf(name),
    },
    bucket: new TokenBucket({ capacity: 30, perSecond: 1 }),
    deliver: (event) => {
      engine
        .dispatch(event)
        .then(
          (outcome) => {
            log(`hook ${event.type}: ${outcome}`)
            return outcome
          },
          (err: unknown) => {
            log(`hook ${event.type}: el despacho falló: ${describeError(err)}`)
            return undefined
          },
        )
        .then((outcome) => {
          if (outcome !== 'duplicate') sample(event)
        })
        .catch((err: unknown) => log(`hook ${event.type}: la muestra falló: ${describeError(err)}`))
    },
    log,
  })
}
