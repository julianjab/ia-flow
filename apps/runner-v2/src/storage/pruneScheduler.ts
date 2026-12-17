/**
 * La poda de la base de actividad, en segundo plano: arranca un rato después de que el servidor
 * escucha y vuelve cada tanto. Cada paso (`ActivityStore.pruneSteps`, una transacción corta) corre
 * en su propio tick: un webhook o un `/health` que llega en el medio no espera a que termine. Antes
 * corría entera y sincrónica al montar la bandeja: con una base de 9 GB, recorrer la traza tardaba
 * más que la liveness y el pod no llegaba a escuchar (T47).
 */

/** Cuánto espera la primera poda después de arrancar. */
export const PRUNE_FIRST_DELAY_MS = 30_000

/** Cada cuánto se vuelve a podar. */
export const PRUNE_EVERY_MS = 3_600_000

export interface PruneSchedulerOptions {
  /** Los pasos de una poda: un iterable nuevo por corrida. */
  steps: () => Iterable<unknown>
  log: (line: string) => void
  firstDelayMs?: number
  everyMs?: number
  /** Cómo se cede el event loop entre pasos (tests: inmediato). */
  yieldTurn?: () => Promise<void>
  /** El reloj de los timers (tests: uno falso). */
  timers?: {
    setTimeout: (fn: () => void, ms: number) => unknown
    clearTimeout: (timer: unknown) => void
  }
}

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Si un paso cambió algo: alguno de sus conteos (`traces`, `events`, `payloads`…) es positivo. */
const changedSomething = (step: unknown) =>
  typeof step === 'object' &&
  step !== null &&
  Object.values(step).some((value) => typeof value === 'number' && value > 0)

/** Corre una poda entera, cediendo entre pasos. Devuelve cuántos pasos cambiaron algo: los que
 *  recorren sin borrar (un rango de traza viva) no cuentan. */
export async function pruneInBackground(
  steps: Iterable<unknown>,
  yieldTurn: () => Promise<void> = nextTick,
): Promise<number> {
  let changed = 0
  for (const step of steps) {
    if (changedSomething(step)) changed++
    await yieldTurn()
  }
  return changed
}

/** Programa la poda: la primera a `firstDelayMs`, después cada `everyMs`, sin solaparse. Devuelve
 *  cómo pararla. */
export function startPruning(options: PruneSchedulerOptions): () => void {
  const timers = options.timers ?? {
    setTimeout: (fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms)
      timer.unref?.()
      return timer
    },
    clearTimeout: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  }
  let stopped = false
  let timer: unknown
  const schedule = (ms: number) => {
    if (!stopped) timer = timers.setTimeout(run, ms)
  }
  const run = () => {
    const started = Date.now()
    // Dentro de la promesa también lo que tira al armar los pasos: si no, se escapa del `catch` y
    // la siguiente poda nunca se programa.
    Promise.resolve()
      .then(() => pruneInBackground(options.steps(), options.yieldTurn))
      .then((changed) => {
        if (changed > 0) {
          options.log(`poda de la base: ${changed} lotes con cambios en ${Date.now() - started} ms`)
        }
      })
      .catch((err: unknown) => options.log(`poda de la base: ${err}`))
      .finally(() => schedule(options.everyMs ?? PRUNE_EVERY_MS))
  }
  schedule(options.firstDelayMs ?? PRUNE_FIRST_DELAY_MS)
  return () => {
    stopped = true
    if (timer !== undefined) timers.clearTimeout(timer)
  }
}
