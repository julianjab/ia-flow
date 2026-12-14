/**
 * La fuente de un ámbito como la ve el engine: la de la base, más «pausar todo». Mientras su
 * instalación está en pausa, `explainMismatch` —el primer filtro de la cascada del engine (fuente →
 * pipeline → paso)— dice que no a todo evento nuevo, y el motivo queda en `explain` y en la traza.
 *
 * Por qué el filtro de la fuente y no un `list()` vacío: las pipelines siguen listadas, así una
 * ejecución que ya corre o espera (una pausa que se retoma por el id de su pipeline en SU fuente,
 * `DispatchPlanner.findCandidate`) sigue sin cortarse; y nadie tiene que vigilar la pausa: se lee
 * en cada evento.
 */
import {
  type Catalogs,
  DefinitionPipelineSource,
  type DefinitionSource,
} from '@ia-flow/agent-engine-definitions'

export class ScopePipelineSource extends DefinitionPipelineSource {
  constructor(
    datasource: DefinitionSource,
    catalogs: Catalogs,
    private readonly installationId: number,
    private readonly paused: (installationId: number) => boolean,
  ) {
    super(datasource, catalogs)
  }

  explainMismatch(): string | undefined {
    return this.paused(this.installationId)
      ? `la instalación ${this.installationId} está en pausa`
      : undefined
  }
}
