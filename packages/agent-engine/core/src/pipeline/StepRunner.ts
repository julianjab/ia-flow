import { createLogger, traced } from '@ia-flow/telemetry'
import type { AgentRunResult } from '../agent/Agent.js'
import {
  type ErrorRoute,
  type ExitDefaults,
  type HandlerOrigin,
  routeTargets,
  withProject,
} from '../routing/ExitRoutes.js'
import type { Pause } from './actions/Pause.js'
import type { ChoiceResult, ChooseStep } from './ChooseStep.js'
import { delegatesToFlow } from './ExitDelegation.js'
import type { ExitEvents } from './ExitEvents.js'
import { GroupProgressTracker } from './groupProgress.js'
import type { GroupResult, MemberVerdict, ParallelGroup } from './ParallelGroup.js'
import type { StepRun, StepVia } from './Pipeline.js'
import type { PipelineGraph } from './PipelineGraph.js'
import {
  INTERRUPTION_STEP,
  type InterruptionReport,
  type PipelineExecutionContext,
  type Runnable,
} from './Runnable.js'
import { stepTrace } from './tracing.js'
import { isTransient, markDeferred, retriesLeft } from './transient.js'

/**
 * Corre UN paso de una pipeline y lo que su resultado pide: si eligió una salida, su `report`
 * (el cierre del turno, ANTES que los destinos: el siguiente agente tiene que ver ese comentario)
 * y sus destinos en orden; si tiró, el `onError` que le toca; si lo interrumpieron mientras
 * corría, su `onInterrupt` en vez de todo eso. Cada paso que corre abre su span. Cómo terminó un
 * agente se publica además como evento (`ExitEvents`): la salida entre su `report` y sus
 * destinos, el fallo y la interrupción antes de lo que corre por ellos.
 */
export class StepRunner {
  readonly log = createLogger('agent-engine.pipeline')
  /** Las corridas (su `ctx`) en las que ya terminó un agente: reintentarlas lo correría de nuevo
   *  —su costo, sus comentarios—, así que un fallo transitorio después ya no se reintenta. */
  private readonly agentsDone = new WeakSet<PipelineExecutionContext>()

  constructor(
    private readonly pipelineId: string,
    private readonly graph: PipelineGraph,
    private readonly defaults: ExitDefaults,
    private readonly events: ExitEvents,
  ) {}

  /**
   * Corre `step` si su `when` lo deja. Devuelve la pausa si el paso —o un destino de la salida que
   * eligió— pidió pausar: la pipeline corta ahí.
   *
   * `handleErrors: false` para los pasos que corren DENTRO de un `onError`: si fallara, por
   * ejemplo, el `+blocked` del proyecto, volver a aplicar ese mismo `onError` sería un loop.
   */
  async run(
    step: Runnable,
    input: unknown,
    ctx: PipelineExecutionContext,
    via: StepVia,
    handleErrors = true,
  ): Promise<Pause | undefined> {
    return (await this.attempt(step, input, ctx, via, handleErrors)).paused
  }

  /** Como `run`, y además si el paso corrió o su `when`/`whenText` lo salteó — lo que necesita
   *  una pipeline `firstMatch` para saber cuándo cortar. */
  async attempt(
    step: Runnable,
    input: unknown,
    ctx: PipelineExecutionContext,
    via: StepVia,
    handleErrors = true,
  ): Promise<{ ran: boolean; paused?: Pause }> {
    if (!step.shouldRun(ctx)) return { ran: false }
    const payload = ctx.event.payload
    const subject = typeof payload === 'object' && payload !== null ? payload : {}
    const textMismatch = await step.explainText(subject, ctx.classifier, ctx.event)
    if (textMismatch) {
      this.log.info(`${this.pipelineId}: ${step.id ?? 'paso'} no corre — ${textMismatch}`)
      return { ran: false }
    }
    const run = await this.runDue(step, input, ctx, via, handleErrors)
    return 'paused' in run && run.paused ? { ran: true, paused: run.paused } : { ran: true }
  }

  @traced(stepTrace)
  private async runDue(
    step: Runnable,
    input: unknown,
    ctx: PipelineExecutionContext,
    _via: StepVia,
    handleErrors = true,
  ): Promise<StepRun> {
    // Un `choose` no corre: corre su primera alternativa que pasa, como un paso más (con su propio
    // span, sus salidas, su `onError` y su pausa). Un error que ésa no maneja sube tal cual.
    if (step.alternatives) return this.runChoice(step as ChooseStep, input, ctx, handleErrors)
    let out: unknown
    try {
      out = step.members
        ? await this.runGroup(step as ParallelGroup, ctx)
        : await step.run(ctx, input)
      if (step.members || step.kind === 'agent') this.agentsDone.add(ctx)
    } catch (err) {
      return this.failed(step, err, ctx, handleErrors)
    }
    if (this.interruptedIn(step, ctx)) {
      if (step.id) ctx.steps[step.id] = out
      const report = await this.interrupt(step, progressOf(step, out), ctx)
      return { output: out, interrupted: report }
    }
    const outcome = step.outcome(out)
    if (outcome.kind === 'pause') {
      return { output: outcome.pause.describe(), paused: outcome.pause }
    }
    if (step.id) ctx.steps[step.id] = out
    if (outcome.kind === 'output') return { output: out }
    if (outcome.kind === 'branch') return this.runBranch(step, outcome.branch, out, ctx)

    const exit = this.graph.resolve(step).exits.find((e) => e.name === outcome.exit)
    if (!exit) return { output: out }
    const { payload } = outcome
    let paused = exit.report
      ? await this.run(exit.report, payload.report, ctx, `report:${exit.name}`)
      : undefined
    await this.events.exit(step, out, exit, payload, ctx)
    // Los destinos base de una salida no reclamada ya corrieron: su flujo default, anidado en
    // el despacho del evento que se acaba de publicar (`DefaultFlowStep`).
    if (ctx.defaultFlows && step.kind === 'agent' && delegatesToFlow(exit)) {
      return { output: out, exit: { exit, payload }, ...(paused ? { paused } : {}) }
    }
    for (const target of exit.targets) {
      paused =
        (await this.run(
          target,
          target.id ? payload[target.id] : undefined,
          ctx,
          `exit:${exit.name}`,
        )) ?? paused
      // Un agente destino al que interrumpieron ya corrió su `onInterrupt`: el resto no corre.
      if (paused || ctx.execution?.interruption) break
    }
    return { output: out, exit: { exit, payload }, ...(paused ? { paused } : {}) }
  }

  /** Una pausa con sondeo que ya sabe su rama (el CI ya había terminado): corre sus destinos acá,
   *  como si hubiera despertado por ella, sin pausar. Lo que puede pausar va último (lo valida
   *  `PipelineGraph`), así que una pausa de un destino corta igual que en una salida. */
  private async runBranch(
    step: Runnable,
    branch: string,
    out: unknown,
    ctx: PipelineExecutionContext,
  ): Promise<StepRun> {
    let paused: Pause | undefined
    for (const target of step.asResumable()?.targetsOf(branch) ?? []) {
      paused = await this.run(target, undefined, ctx, `branch:${branch}`)
      if (paused || ctx.execution?.interruption) break
    }
    return { output: out, ...(paused ? { paused } : {}) }
  }

  /** La primera alternativa cuyo `when`/`whenText` pasa, como cualquier paso. En `steps.<id>`
   *  queda cuál corrió; si ninguna pasó, `chose: null` y la pipeline sigue. */
  private async runChoice(
    step: ChooseStep,
    input: unknown,
    ctx: PipelineExecutionContext,
    handleErrors: boolean,
  ): Promise<StepRun> {
    const via: StepVia = `choose:${step.id ?? ''}`
    for (const alternative of step.alternatives) {
      const { ran, paused } = await this.attempt(alternative, input, ctx, via, handleErrors)
      if (!ran) continue
      const output: ChoiceResult = { chose: alternative.id ?? alternative.constructor.name }
      if (step.id) ctx.steps[step.id] = output
      return { output, ...(paused ? { paused } : {}) }
    }
    const output: ChoiceResult = { chose: null }
    if (step.id) ctx.steps[step.id] = output
    this.log.info(`${this.pipelineId}: ${step.id ?? 'choose'}: ninguna alternativa pasa su when`)
    return { output }
  }

  /** Qué pasa con un paso que tiró: su `onInterrupt` si lo interrumpieron, su `onError` (o
   *  `continueOnError`), o el error sigue para arriba. */
  private async failed(
    step: Runnable,
    err: unknown,
    ctx: PipelineExecutionContext,
    handleErrors: boolean,
  ): Promise<StepRun> {
    const error = err instanceof Error ? err : new Error(String(err))
    // Interrumpido: lo que haya hecho al parar (incluso fallar) ya no decide nada.
    if (this.interruptedIn(step, ctx)) {
      return { output: undefined, interrupted: await this.interrupt(step, error.message, ctx) }
    }
    // El proceso se apaga: el error es del apagado y la ejecución se retoma al reiniciar.
    if (ctx.execution?.stopping) throw err
    // Infraestructura (un límite de tasa, un 5xx): no es de la task, el engine reintenta el
    // evento. Sin `onError` — su `+blocked` dejaba la card trabada por un 403 de ráfaga. El
    // último intento sí lo corre. Un paso con `continueOnError` (opcional) sigue sin él.
    if (handleErrors && isTransient(error) && this.retryable(ctx)) {
      if (step.continueOnError) return { error, handledBy: 'continueOnError' }
      markDeferred(err)
      throw err
    }
    const handling = handleErrors ? this.errorHandling(step, ctx, error) : null
    if (!handling && !step.continueOnError) {
      await this.events.failed(step, error, null, null, ctx)
      throw err
    }
    if (!handling) {
      await this.events.failed(step, error, 'continueOnError', null, ctx)
      return { error, handledBy: 'continueOnError' }
    }
    if (step.id) ctx.steps[step.id] = { error: error.message }
    await this.events.failed(step, error, 'onError', handling.origin, ctx)
    // El `onError` del proyecto ya corrió: su flujo implícito, anidado en ese despacho.
    if (this.delegated(step, handling.origin, ctx)) return { error, handledBy: 'onError' }
    await this.runErrorRoute(handling.report, handling.route, error, ctx)
    return { error, handledBy: 'onError' }
  }

  /** Si un fallo transitorio de esta corrida se puede reintentar re-despachando su evento: le
   *  quedan intentos, no es una reanudación y ningún agente terminó todavía. */
  private retryable(ctx: PipelineExecutionContext): boolean {
    return retriesLeft(ctx.event) && !ctx.resumed && !this.agentsDone.has(ctx)
  }

  /**
   * Corre los miembros de un grupo A LA VEZ y combina su veredicto (`ParallelGroup.until`).
   *
   * Cada miembro corre como un paso más (su `when`/`whenText`, su span) y, si eligió una salida,
   * publica SU reporte — nunca sus destinos: en un grupo la transición es del grupo. Se espera a
   * todos aunque uno falle: los que terminaron ya publicaron, y cortar a los demás a mitad dejaría
   * su trabajo sin reportar.
   *
   * Tira (una vez, para el grupo entero) si un miembro tiró o terminó sin salida (`truncated`,
   * `cancelled`): eso es un error, no un "no pasó" — un corte del provider no puede mandar la
   * tarjeta de vuelta a Build. Interrumpido, devuelve lo que haya y `runDue` corre el
   * `onInterrupt` del grupo una sola vez.
   */
  private async runGroup(
    group: ParallelGroup,
    ctx: PipelineExecutionContext,
  ): Promise<GroupResult> {
    // Su progreso por miembro: si el proceso muere a mitad, la ejecución lo retoma (no queda
    // `failed`) — cada miembro sigue su conversación, y el que ya había votado no corre de nuevo.
    const tracker = new GroupProgressTracker(group, ctx)
    tracker.start()
    const settled = await Promise.allSettled(
      group.members.map(async (member): Promise<MemberRun> => {
        const start = tracker.begin(member)
        if (start.kind === 'done') return { ran: true, verdict: start.verdict }
        const run = await this.runMember(member, group, start.ctx)
        if (run.verdict && !start.ctx.execution?.interruption) tracker.done(member, run.verdict)
        return run
      }),
    ).finally(() => tracker.finish())
    const interrupted = ctx.execution?.interruption !== undefined
    const { members, progress, failures, failed, causes, advisoryFailures } = collectMembers(
      group,
      settled,
      interrupted,
    )
    for (const why of advisoryFailures) {
      this.log.warn(`${this.pipelineId}: el grupo "${group.id}" sigue sin un consultivo — ${why}`)
    }
    if (interrupted) return { members, ...(progress ? { progress } : {}) }
    if (failures.length > 0) {
      throw new GroupFailure(group, failures, failed, causes, Object.keys(members).length > 0)
    }
    const passed = group.verdict(members)
    if (passed === undefined) {
      this.log.warn(`${this.pipelineId}: el grupo "${group.id}" no corrió ningún miembro`)
      return { members }
    }
    return { passed, members }
  }

  /** Un miembro: si su `when` lo deja, corre con su span y publica el reporte de la salida que
   *  eligió. `verdict` ausente = corrió pero no eligió salida. */
  private async runMember(
    member: Runnable,
    group: ParallelGroup,
    ctx: PipelineExecutionContext,
  ): Promise<MemberRun> {
    if (!member.shouldRun(ctx)) return { ran: false }
    const payload = ctx.event.payload
    const subject = typeof payload === 'object' && payload !== null ? payload : {}
    const textMismatch = await member.explainText(subject, ctx.classifier, ctx.event)
    if (textMismatch) {
      this.log.info(`${this.pipelineId}: ${member.id ?? 'paso'} no corre — ${textMismatch}`)
      return { ran: false }
    }
    const run = await this.runMemberDue(member, undefined, ctx, `group:${group.id}`)
    if ('error' in run) throw run.error
    const result = run.output as AgentRunResult | undefined
    const summary = result?.output?.summary
    if (ctx.execution?.interruption) {
      const left = result?.progress ?? summary
      return { ran: true, ...(left ? { progress: left } : {}) }
    }
    if (!run.exit) return { ran: true }
    return { ran: true, verdict: { exit: run.exit.exit.name, ...(summary ? { summary } : {}) } }
  }

  @traced(stepTrace)
  private async runMemberDue(
    member: Runnable,
    _input: unknown,
    ctx: PipelineExecutionContext,
    _via: StepVia,
  ): Promise<StepRun> {
    const out = await member.run(ctx)
    if (member.id) ctx.steps[member.id] = out
    const outcome = member.outcome(out)
    if (outcome.kind === 'pause' || outcome.kind === 'branch') {
      throw new Error(`${member.id}: un miembro de un grupo no puede pausar`)
    }
    if (outcome.kind === 'output' || ctx.execution?.interruption) return { output: out }
    const exit = this.graph.resolve(member).exits.find((e) => e.name === outcome.exit)
    if (!exit) return { output: out }
    if (exit.report) {
      await this.run(exit.report, outcome.payload.report, ctx, `report:${exit.name}`)
    }
    return { output: out, exit: { exit, payload: outcome.payload } }
  }

  /** Si a `step` lo interrumpieron mientras corría: sólo se interrumpe a un agente en su loop, y
   *  una vez — la que ya dejó su `InterruptionReport` fue la de otro paso. */
  private interruptedIn(step: Runnable, ctx: PipelineExecutionContext): boolean {
    return (
      (step.kind === 'agent' || step.kind === 'group') &&
      ctx.execution?.interruption !== undefined &&
      ctx.steps[INTERRUPTION_STEP] === undefined
    )
  }

  /**
   * En vez de las salidas del agente: deja en `steps.interruption` por qué paró y en qué quedó, y
   * corre el `onInterrupt` de su cascada (sin `onError`: si falla, falla la corrida). La pipeline
   * corta después (`Pipeline.execute`).
   */
  private async interrupt(
    step: Runnable,
    progress: string,
    ctx: PipelineExecutionContext,
  ): Promise<InterruptionReport> {
    const interruption = ctx.execution?.interruption
    if (!interruption) throw new Error(`Pipeline(${this.pipelineId}): no hay interrupción`)
    const report: InterruptionReport = { ...interruption, agent: step.id ?? '', progress }
    ctx.steps[INTERRUPTION_STEP] = report
    const route =
      step.exitRoutes !== undefined
        ? withProject(this.graph.resolve(step), ctx.defaults).onInterrupt
        : null
    await this.events.interrupted(step, report, route?.origin ?? null, ctx)
    // El `onInterrupt` del proyecto ya corrió: su flujo implícito, anidado en ese despacho.
    if (this.delegated(step, route?.origin ?? null, ctx)) return report
    for (const target of routeTargets(route?.route.to)) {
      if (await this.run(target, undefined, ctx, 'onInterrupt', false)) {
        throw new Error(
          `Pipeline(${this.pipelineId}): un \`onInterrupt\` no puede pausar la ejecución`,
        )
      }
    }
    return report
  }

  /** Si lo que cubre a `step` (su `onError`, su `onInterrupt`) viene del proyecto y lo corre el
   *  flujo implícito del proyecto (`projectFlowsOf`), no la ejecución: sólo con el engine
   *  escuchando el bus, y sólo para un agente. */
  private delegated(
    step: Runnable,
    origin: HandlerOrigin | null | undefined,
    ctx: PipelineExecutionContext,
  ): boolean {
    return ctx.defaultFlows === true && step.kind === 'agent' && origin === 'project'
  }

  /** El `onError` que aplica a un paso, de qué nivel sale, y el `report` con el que se anuncia.
   *  Un paso que elige salidas usa su cascada (paso > pipeline > agente); cualquier otro: el suyo
   *  > el de la pipeline. Si nadie lo define, el del proyecto. Un grupo sin `report` se anuncia
   *  con el del miembro que falló. */
  private errorHandling(
    step: Runnable,
    ctx: PipelineExecutionContext,
    error: Error,
  ): { route: ErrorRoute; origin: HandlerOrigin; report: Runnable | null } | null {
    if (step.exitRoutes !== undefined) {
      const resolved = withProject(this.graph.resolve(step), ctx.defaults)
      return resolved.onError
        ? {
            route: resolved.onError.route,
            origin: resolved.onError.origin,
            report: resolved.report?.target ?? this.failedMemberReport(error),
          }
        : null
    }
    const found = firstSetWithOrigin([
      ['step', step.onError],
      ['pipeline', this.defaults.onError],
      ['project', ctx.defaults?.onError],
    ])
    if (!found) return null
    return { ...found, report: this.defaults.report ?? this.failedMemberReport(error) }
  }

  /** El `report` del primer miembro que hizo fallar al grupo y tiene uno (el comentario de un
   *  agente). Sin esto, un grupo cuyo reporte vive en cada agente fallaba sin decir por qué: la
   *  card quedaba `blocked` y el motivo sólo en la traza (subscriptions#1892). */
  private failedMemberReport(error: Error): Runnable | null {
    if (!(error instanceof GroupFailure)) return null
    for (const member of error.failed) {
      if (member.exitRoutes === undefined) continue
      const report = this.graph.resolve(member).report?.target
      if (report) return report
    }
    return null
  }

  private async runErrorRoute(
    report: Runnable | null,
    route: ErrorRoute,
    error: Error,
    ctx: PipelineExecutionContext,
  ): Promise<void> {
    const reportPaused =
      report && route.report
        ? await this.run(report, route.report(error), ctx, 'onError.report', false)
        : undefined
    for (const target of routeTargets(route.to)) {
      // El `onError` del proyecto recién se conoce al correr: lo que el grafo no pudo validar.
      if ((await this.run(target, route.input?.(error), ctx, 'onError', false)) ?? reportPaused) {
        throw new Error(`Pipeline(${this.pipelineId}): un \`onError\` no puede pausar la ejecución`)
      }
    }
  }
}

/** El primer nivel que lo define, del más específico al más general, y cuál. `null` corta:
 *  "ninguno". */
function firstSetWithOrigin<T>(
  layers: Array<[HandlerOrigin, T | null | undefined]>,
): { route: T; origin: HandlerOrigin } | null {
  for (const [origin, value] of layers) {
    if (value === undefined) continue
    return value === null ? null : { route: value, origin }
  }
  return null
}

type MemberRun = { ran: boolean; verdict?: MemberVerdict; progress?: string }

/** Lo que dejó cada miembro: su veredicto, en qué quedó si cedió, y qué falló. Sin salida cuenta
 *  como falla — salvo interrumpido, donde ceder sin salida es lo esperado. La falla de un
 *  consultivo (`ParallelGroup.advisory`) va aparte: no hace fallar al grupo. */
function collectMembers(
  group: ParallelGroup,
  settled: PromiseSettledResult<MemberRun>[],
  interrupted: boolean,
): {
  members: Record<string, MemberVerdict>
  progress?: Record<string, string>
  failures: string[]
  /** Los miembros que votan y fallaron, en orden. */
  failed: Runnable[]
  /** El error de cada falla de `failed`. */
  causes: unknown[]
  advisoryFailures: string[]
} {
  const members: Record<string, MemberVerdict> = {}
  const progress: Record<string, string> = {}
  const failures: string[] = []
  const failed: Runnable[] = []
  const causes: unknown[] = []
  const advisoryFailures: string[] = []
  settled.forEach((result, index) => {
    const member = group.members[index]
    const id = member?.id ?? `#${index}`
    const fail = (why: string, cause: unknown) => {
      if (group.isAdvisory(id)) return void advisoryFailures.push(why)
      failures.push(why)
      causes.push(cause)
      if (member) failed.push(member)
    }
    if (result.status === 'rejected') {
      fail(`${id}: ${(result.reason as Error)?.message ?? String(result.reason)}`, result.reason)
      return
    }
    const { ran, verdict, progress: left } = result.value
    if (!ran) return
    if (verdict) members[id] = verdict
    if (left) progress[id] = left
    if (!verdict && !interrupted) fail(`${id}: terminó sin elegir salida`, undefined)
  })
  return {
    members,
    ...(Object.keys(progress).length > 0 ? { progress } : {}),
    failures,
    failed,
    causes,
    advisoryFailures,
  }
}

/** Un grupo que falló porque falló alguno de los miembros que votan: el mensaje dice cuál y por
 *  qué, y `failed` deja que su `onError` se anuncie con el reporte de ese miembro. Es transitorio
 *  (`pipeline/transient.ts`) si todas sus fallas lo son y ningún miembro llegó a votar: si uno
 *  votó, reintentar el grupo lo correría de nuevo. */
export class GroupFailure extends Error {
  readonly transient: boolean

  constructor(
    group: ParallelGroup,
    failures: string[],
    readonly failed: Runnable[],
    causes: unknown[] = [],
    someoneVoted = false,
  ) {
    super(`grupo "${group.id}": ${failures.join('; ')}`)
    this.name = 'GroupFailure'
    this.transient =
      !someoneVoted && causes.length > 0 && causes.every((cause) => isTransient(cause))
  }
}

/** En qué quedó un paso interrumpido: lo que entregó un agente en `yield_turn` (o su resumen), o
 *  lo de cada miembro de un grupo. */
function progressOf(step: Runnable, out: unknown): string {
  if (step.members) {
    const group = out as GroupResult | undefined
    const left = {
      ...Object.fromEntries(
        Object.entries(group?.members ?? {}).map(([id, v]) => [id, v.summary ?? v.exit]),
      ),
      ...group?.progress,
    }
    return Object.entries(left)
      .map(([id, text]) => `${id}: ${text}`)
      .join('\n')
  }
  const { output, progress } = out as AgentRunResult
  return progress ?? output.summary ?? ''
}
