import {
  END,
  type ExitDefaults,
  type ExitRoutes,
  type ProjectDefaults,
  type ResolvedRoutes,
  resolveRoutes,
  routeTargets,
  submitSchemaFor,
  withProject,
} from '../routing/ExitRoutes.js'
import type { Resumable, Runnable } from './Runnable.js'

/** `step` y, si es un `choose`, sus alternativas (recursivo): los pasos de `do[]` que pueden
 *  correr de verdad en ese lugar. */
function withAlternatives(step: Runnable): Runnable[] {
  return [step, ...(step.alternatives ?? []).flatMap(withAlternatives)]
}

export interface PipelineGraphProps {
  pipelineId: string
  do: Runnable[]
  defaults: ExitDefaults
  /** Overrides de rutas por paso que elige salidas (clave: su `id`). */
  stepRoutes: Record<string, ExitRoutes>
}

/**
 * El grafo de una pipeline, analizado UNA vez al construirla: qué pasos eligen salidas (agentes),
 * qué pausas se alcanzan, qué pasos sólo corren como destino de una ruta, y que todo el cableado
 * sea válido (salidas con destino, overrides que existen, sin ciclos entre agentes, pausas que se
 * pueden reanudar).
 *
 * Pregunta a cada paso por lo que sabe hacer (`exitRoutes`, `asResumable`), no por su clase: un
 * tipo de paso nuevo que elige salidas o pausa entra sin tocar esto.
 */
export class PipelineGraph {
  private readonly pipelineId: string
  private readonly steps: Runnable[]
  private readonly defaults: ExitDefaults
  private readonly stepRoutes: Record<string, ExitRoutes>
  /** Los pasos que eligen salidas, de `do[]` y de las rutas de la pipeline, por id. */
  private readonly agentSteps: Map<string, Runnable>
  /** Las pausas de `do[]` y de los destinos de las salidas (y de sus ramas), por id. */
  private readonly pauses: Map<string, Resumable>
  /** Los pasos que sólo corren como destino de una ruta: `do[]` los saltea. */
  readonly routed: Set<Runnable>
  /** Los miembros de cada grupo `parallel`, con su grupo. Se llena en `findAgents`, antes de
   *  resolver nada: `resolve` lo necesita. */
  private readonly groupOf = new Map<Runnable, Runnable>()

  constructor(props: PipelineGraphProps) {
    this.pipelineId = props.pipelineId
    this.steps = props.do
    this.defaults = props.defaults
    this.stepRoutes = props.stepRoutes
    this.agentSteps = this.findAgents()
    this.routed = this.validate()
    this.pauses = this.findPauses()
  }

  /** Los pasos que eligen salidas, en orden de aparición. */
  get agents(): Runnable[] {
    return [...this.agentSteps.values()]
  }

  /** Si cada corrida tiene que ser una ejecución: corre agentes, o puede pausarse (una pausa
   *  sólo existe dentro de una ejecución). */
  get needsExecution(): boolean {
    return this.agentSteps.size > 0 || this.pauses.size > 0
  }

  /** Las rutas de un paso que elige salidas en esta pipeline: la cascada paso > pipeline > agente. */
  resolve(step: Runnable): ResolvedRoutes {
    return resolveRoutes(step.id as string, step.exitRoutes ?? {}, {
      pipeline: this.defaults,
      step: this.groupOf.has(step) ? this.memberLayer(step) : this.stepRoutes[step.id as string],
    })
  }

  /**
   * Las rutas de un miembro de un grupo: sus salidas son VEREDICTO y reporte, nunca transición —
   * todas llevan a `END`, aunque el agente declare destinos. Si dos miembros movieran la tarjeta
   * en sentidos opuestos, ganaría el último en terminar; la transición es del grupo.
   */
  private memberLayer(step: Runnable): ExitRoutes {
    const override = this.stepRoutes[step.id as string]
    const vocabulary = Object.keys(step.exitRoutes?.routes ?? {})
    return {
      ...override,
      routes: Object.fromEntries(
        vocabulary.map((name) => {
          const route = override?.routes?.[name]
          return [name, route === null ? null : { ...route, to: END }]
        }),
      ),
    }
  }

  /** Las rutas efectivas del agente `agentId` en esta pipeline. Con `project`, el `onError` y el
   *  `onInterrupt` que nadie de la cascada define son los del proyecto (`withProject`). */
  routesOf(agentId: string, project?: ProjectDefaults): ResolvedRoutes {
    const agent = this.agentSteps.get(agentId)
    if (!agent) {
      throw new Error(`Pipeline(${this.pipelineId}): no corre ningún agente "${agentId}"`)
    }
    return withProject(this.resolve(agent), project)
  }

  /** La pausa con ese id, en `do[]` o como destino de alguna salida. */
  pause(pauseId: string): Resumable {
    const pause = this.pauses.get(pauseId)
    if (!pause) throw new Error(`Pipeline(${this.pipelineId}): no hay una pausa "${pauseId}"`)
    return pause
  }

  /** Lo que corre al retomar por `branch` desde `id`: los destinos de esa rama de la pausa, o el
   *  agente mismo si lo que se retoma es uno que guardaba su progreso cuando el proceso murió. */
  resumeTargets(id: string, branch: string): Runnable[] {
    const pause = this.pauses.get(id)
    if (pause) return pause.resumesItself ? [pause as unknown as Runnable] : pause.targetsOf(branch)
    const agent = this.agentSteps.get(id)
    if (agent) return [agent]
    throw new Error(`Pipeline(${this.pipelineId}): no hay una pausa ni un agente "${id}"`)
  }

  private findAgents(): Map<string, Runnable> {
    const agents = new Map<string, Runnable>()
    const visit = (step: Runnable) => {
      for (const member of step.members ?? []) {
        this.groupOf.set(member, step)
        visit(member)
      }
      for (const alternative of step.alternatives ?? []) visit(alternative)
      if (step.exitRoutes === undefined) return
      const existing = agents.get(step.id as string)
      if (existing === step) return
      if (existing) {
        throw new Error(
          `Pipeline(${this.pipelineId}): dos agentes distintos con el id "${step.id}"`,
        )
      }
      agents.set(step.id as string, step)
      for (const route of Object.values(this.stepRoutes[step.id as string]?.routes ?? {})) {
        for (const target of routeTargets(route?.to)) visit(target)
      }
    }
    for (const step of this.steps) visit(step)
    return agents
  }

  private findPauses(): Map<string, Resumable> {
    const pauses = new Map<string, Resumable>()
    const seen = new Set<Runnable>()
    const walk = (steps: Runnable[]) => {
      for (const step of steps) {
        if (seen.has(step)) continue
        seen.add(step)
        const pause = step.asResumable()
        if (pause) {
          pauses.set(pause.id, pause)
          walk(pause.allTargets)
        }
        if (step.alternatives) walk(step.alternatives)
        // Un agente que espera es una pausa Y elige salidas.
        if (step.exitRoutes !== undefined) {
          walk(this.resolve(step).exits.flatMap((exit) => exit.targets))
        }
      }
    }
    walk([...this.steps])
    return pauses
  }

  private validate(): Set<Runnable> {
    for (const agentId of Object.keys(this.stepRoutes)) {
      if (!this.agentSteps.has(agentId)) {
        throw new Error(
          `Pipeline(${this.pipelineId}): routes.${agentId} sobrescribe un agente que la pipeline no corre`,
        )
      }
    }

    const routed = new Set<Runnable>()
    const next = new Map<Runnable, Runnable[]>()
    for (const agent of this.agentSteps.values()) {
      const resolved = this.resolve(agent)
      const children: Runnable[] = []
      for (const exit of resolved.exits) {
        submitSchemaFor(agent.id as string, exit)
        for (const target of exit.targets) {
          routed.add(target)
          if (target.exitRoutes !== undefined) children.push(target)
        }
        if (exit.report) routed.add(exit.report)
      }
      for (const target of routeTargets(resolved.onError?.route.to)) routed.add(target)
      next.set(agent, children)
    }
    for (const step of this.steps.flatMap(withAlternatives)) {
      for (const target of routeTargets(step.onError?.to)) routed.add(target)
    }
    for (const target of routeTargets(this.defaults.onError?.to)) routed.add(target)
    this.assertNoCycles(next)
    this.assertGroups()
    this.assertPausesResumable()
    return routed
  }

  /**
   * Una pausa se reanuda desde su `Checkpoint`, que sabe seguir `do[]` pero no una lista de
   * destinos a medias ni un `onError`. Por eso, al construir: lo que puede pausar (una pausa, o un
   * agente que llega a una por sus salidas) va ÚLTIMO en su lista de destinos — si no, lo que viene
   * después se perdería sin error —, y nunca en un `onError`.
   */
  private assertPausesResumable(): void {
    const known = new Map<Runnable, boolean>()
    const canPause = (step: Runnable): boolean => {
      const cached = known.get(step)
      if (cached !== undefined) return cached
      known.set(step, false)
      const result =
        step.asResumable() !== undefined ||
        (step.alternatives ?? []).some(canPause) ||
        (step.exitRoutes !== undefined &&
          this.resolve(step).exits.some((exit) => exit.targets.some(canPause)))
      known.set(step, result)
      return result
    }
    const name = (step: Runnable) => step.id ?? step.constructor.name
    const assertLast = (targets: Runnable[], where: string) => {
      targets.forEach((target, index) => {
        if (index < targets.length - 1 && canPause(target)) {
          throw new Error(
            `Pipeline(${this.pipelineId}): ${where}: "${name(target)}" puede pausar y no es el último destino — lo que sigue no se reanudaría`,
          )
        }
      })
    }
    const assertNoPause = (targets: Runnable[], where: string) => {
      for (const target of targets) {
        if (canPause(target)) {
          throw new Error(
            `Pipeline(${this.pipelineId}): ${where}: un \`onError\` no puede pausar ("${name(target)}")`,
          )
        }
      }
    }

    const checked = new Set<Resumable>()
    const checkPause = (step: Runnable) => {
      const pause = step.asResumable()
      if (!pause || checked.has(pause)) return
      checked.add(pause)
      for (const target of pause.allTargets) checkPause(target)
    }
    for (const agent of this.agentSteps.values()) {
      const resolved = this.resolve(agent)
      for (const exit of resolved.exits) {
        assertLast(exit.targets, `${agent.id}.${exit.name}`)
        for (const target of exit.targets) checkPause(target)
      }
      assertNoPause(routeTargets(resolved.onError?.route.to), `${agent.id}.onError`)
    }
    for (const step of this.steps.flatMap(withAlternatives)) {
      assertNoPause(routeTargets(step.onError?.to), `${step.id ?? 'paso'}.onError`)
      checkPause(step)
    }
    assertNoPause(routeTargets(this.defaults.onError?.to), 'onError')
    for (const pause of checked) {
      for (const branch of pause.branchNames) {
        assertLast(pause.targetsOf(branch), `${pause.id}.${branch}`)
      }
    }
  }

  /** Lo que un miembro de un grupo no puede hacer, y lo que el grupo tiene que poder evaluar. */
  private assertGroups(): void {
    const groups = new Set(this.groupOf.values())
    for (const [member, group] of this.groupOf) {
      const where = `Pipeline(${this.pipelineId}): el grupo "${group.id}"`
      if (member.id === group.id) {
        throw new Error(`${where} tiene un miembro con su mismo id`)
      }
      if (member.asResumable() !== undefined) {
        throw new Error(
          `${where}: "${member.id}" puede pausar, y un miembro no puede — su grupo no sabría por dónde seguir`,
        )
      }
      const withTargets = Object.entries(this.stepRoutes[member.id as string]?.routes ?? {})
        .filter(([, route]) => route?.to !== undefined)
        .map(([name]) => name)
      if (withTargets.length > 0) {
        throw new Error(
          `${where}: routes.${member.id} le pone destino a ${withTargets.join(', ')} — en un grupo la transición es del grupo (sus routes.passed/failed)`,
        )
      }
    }
    for (const group of groups) {
      const { passingExits, isAdvisory } = group as {
        passingExits?: string[]
        isAdvisory?: (id: string | undefined) => boolean
      }
      const wanted = passingExits ?? []
      // Sólo vota quien no es consultivo: una salida que sólo declara un consultivo nunca cuenta.
      const declared = new Set(
        (group.members ?? [])
          .filter((m) => !isAdvisory?.call(group, m.id))
          .flatMap((m) => this.resolve(m).exits.map((exit) => exit.name)),
      )
      const unknown = wanted.filter((exit) => !declared.has(exit))
      if (unknown.length > 0) {
        throw new Error(
          `Pipeline(${this.pipelineId}): el grupo "${group.id}" espera ${unknown.join(', ')}, que ningún miembro que vota declara — declaradas: ${[...declared].join(', ')}`,
        )
      }
    }
  }

  private assertNoCycles(next: Map<Runnable, Runnable[]>): void {
    const done = new Set<Runnable>()
    const visiting: Runnable[] = []
    const walk = (agent: Runnable) => {
      if (done.has(agent)) return
      const at = visiting.indexOf(agent)
      if (at !== -1) {
        const cycle = [...visiting.slice(at), agent].map((a) => a.id).join(' → ')
        throw new Error(
          `Pipeline(${this.pipelineId}): ciclo entre agentes (${cycle}) — un loop pasa por un evento, no por una ruta`,
        )
      }
      visiting.push(agent)
      for (const child of next.get(agent) ?? []) walk(child)
      visiting.pop()
      done.add(agent)
    }
    for (const agent of next.keys()) walk(agent)
  }
}
