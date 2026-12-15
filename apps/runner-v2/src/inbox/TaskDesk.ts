/**
 * Lo que el runner sabe hacerle a una task fuera de GitHub: volver a despachar su último evento,
 * volver a correr su review, pedirle al agente que pare. Lo conecta `mountInbox` (tiene el engine y la base de actividad); las
 * actions `redispatch_task`, `rerun_review`, `stop_agent` y `reset_runs` lo piden por `services.tasks`. Mismo patrón que
 * `AssistantDesk`: los servicios se arman antes que el engine, y esto se enchufa después.
 */
export interface TaskDeskPort {
  /** Vuelve a despachar el último evento de la task, a nombre de `by`. */
  redispatch(ref: string, by: string): Promise<string>
  /** Vuelve a correr el pipeline de Review, como si la card acabara de llegar ahí. */
  rerunReview(ref: string, by: string): Promise<string>
  /** Vuelve a correr la columna en la que está la card, con el intake leyendo la card y el PR
   *  frescos. Opcional: un puerto viejo no lo trae. */
  rerunStage?(ref: string, by: string): Promise<string>
  /** Le pide al agente que corre para la task que termine su turno, o cancela su ejecución
   *  pausada. Ninguna de las dos aplica salidas. */
  stop(ref: string, by: string): string
  /** Pone en cero los topes de corridas (`maxRuns`) de la task: una persona la destraba y le da
   *  una ronda nueva. Opcional: un puerto viejo no lo trae. */
  resetRuns?(ref: string, by: string): string
  /** Cuándo arrancó la última corrida cerrada de la task (ISO): de ahí sale `task.news` en el
   *  intake. Opcional: un puerto viejo no lo trae. */
  lastRunAt?(ref: string): string | undefined
}

export class TaskDesk {
  private port: TaskDeskPort | undefined

  connect(port: TaskDeskPort): void {
    this.port = port
  }

  private connected(): TaskDeskPort {
    if (!this.port) throw new Error('el runner no está sirviendo la bandeja (--serve)')
    return this.port
  }

  redispatch(ref: string, by: string): Promise<string> {
    return this.connected().redispatch(ref, by)
  }

  rerunReview(ref: string, by: string): Promise<string> {
    return this.connected().rerunReview(ref, by)
  }

  rerunStage(ref: string, by: string): Promise<string> {
    const port = this.connected()
    if (!port.rerunStage) throw new Error('este runner no sabe re-ejecutar una columna')
    return port.rerunStage(ref, by)
  }

  stop(ref: string, by: string): string {
    return this.connected().stop(ref, by)
  }

  resetRuns(ref: string, by: string): string {
    const port = this.connected()
    if (!port.resetRuns) throw new Error('este runner no lleva topes de corridas')
    return port.resetRuns(ref, by)
  }

  /** Sin la bandeja servida (o con un puerto viejo), `undefined`: el evento no trae `task.news`. */
  lastRunAt(ref: string): string | undefined {
    return this.port?.lastRunAt?.(ref)
  }
}
