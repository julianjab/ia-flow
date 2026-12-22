/**
 * Un datasource de definiciones —YAML, SQLite, Postgres…— sólo traduce lo que tiene a
 * `SourceDocs`. Armar las entidades es uno solo para todos: `DefinitionPipelineSource`.
 */
import type {
  Pipeline,
  PipelineSource,
  ProjectDefaults,
  Runnable,
  StaticPipelineSource,
} from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import type { Catalogs } from './Catalogs.js'
import { SourceBuilder, type SourceDocs } from './SourceBuilder.js'
import type { UnknownTrigger } from './triggers.js'

export interface DefinitionSource {
  /** Cambia cuando cambió algo de lo que `read()` devuelve (una fecha, un hash, una versión). */
  version(): string
  /** Las definiciones de la fuente. Tira si no son válidas, diciendo dónde. */
  read(): SourceDocs
}

/**
 * Las pipelines de un `DefinitionSource`, en vivo: el engine consulta `list()` en cada evento y,
 * si cambió la versión, se vuelven a leer y armar. Una versión inválida se loguea y sigue la
 * última buena — un typo no apaga la fuente —; la primera carga, en cambio, tira.
 *
 * Una pausa se reanuda en la pipeline con el mismo id; si su `do[]` cambió mientras esperaba, el
 * `Checkpoint` lo detecta y la ejecución falla en vez de seguir en otro paso.
 */
export class DefinitionPipelineSource implements PipelineSource {
  readonly log = createLogger('agent-engine.definitions')
  private current: StaticPipelineSource
  private loadedVersion: string
  private currentDeprecations: string[] = []
  private currentUnknownTriggers: UnknownTrigger[] = []
  /** Las otras fuentes que leyó la carga (el `ref` de un subagente a otra): si una cambia, ésta se
   *  vuelve a armar, para que el subagente tenga el prompt nuevo. */
  private usedSources: string[] = []

  constructor(
    private readonly datasource: DefinitionSource,
    private readonly catalogs: Catalogs = {},
  ) {
    this.current = this.build()
    this.loadedVersion = this.version()
  }

  get id(): string {
    return this.refresh().id as string
  }

  get defaults(): ProjectDefaults {
    return this.refresh().defaults ?? {}
  }

  /** Quién cumple cada capacidad (`capabilities:` de la fuente), en vivo. */
  get capabilities(): Record<string, Runnable> {
    return this.refresh().capabilities ?? {}
  }

  list(): Pipeline[] {
    return this.refresh().list()
  }

  /** Dónde la versión cargada usa la forma vieja `routes` (core v3): para avisarlo al arrancar. */
  get deprecations(): string[] {
    this.refresh()
    return this.currentDeprecations
  }

  /** Los `on` de la versión cargada que nadie conocido publica (`unknownTriggers`). */
  get unknownTriggers(): UnknownTrigger[] {
    this.refresh()
    return this.currentUnknownTriggers
  }

  private build(): StaticPipelineSource {
    const builder = new SourceBuilder(this.catalogs)
    const built = builder.build(this.datasource.read())
    this.currentDeprecations = [...builder.deprecations]
    this.currentUnknownTriggers = builder.unknownTriggers
    this.usedSources = [...builder.usedSources].sort()
    return built
  }

  /** La de la fuente más la de cada otra fuente que leyó la última carga. */
  private version(): string {
    const own = this.datasource.version()
    if (this.usedSources.length === 0) return own
    const others = this.usedSources.map(
      (id) => `${id}@${this.catalogs.sources?.get(id)?.version() ?? '-'}`,
    )
    return [own, ...others].join('|')
  }

  private refresh(): StaticPipelineSource {
    const version = this.version()
    if (version === this.loadedVersion) return this.current
    // Se marca antes de cargar: una versión rota se loguea una vez, no en cada evento.
    this.loadedVersion = version
    try {
      this.current = this.build()
      // La carga nueva puede leer otras fuentes: su versión es con ellas.
      this.loadedVersion = this.version()
      this.log.info(`${this.current.id}: fuente recargada`, { 'ia.source.id': this.current.id })
    } catch (error) {
      this.log.error(
        `${this.current.id}: no se pudo recargar, sigue la versión anterior — ${(error as Error).message}`,
      )
    }
    return this.current
  }
}
