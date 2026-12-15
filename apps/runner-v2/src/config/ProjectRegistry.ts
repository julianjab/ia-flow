import type { ProjectConfig } from './RunnerConfig.js'

/** `owner/repo` de un repo del catálogo, en minúsculas. */
const repoRefOf = (entry: ProjectConfig['repos'][number]) =>
  `${entry.githubOwner ?? ''}/${entry.githubRepo ?? ''}`.toLowerCase()

/** Un proyecto que entró o salió del registro. */
export type ProjectChange = { added: ProjectConfig } | { removed: ProjectConfig }

/**
 * Los proyectos que el runner monta, en vivo: los del YAML al arrancar y los que se sumen o se
 * saquen después. Quien los usa los lee acá en cada llamada (no captura la lista) y, si arma algo
 * por proyecto (un board), se suscribe a `onChange`.
 */
export class ProjectRegistry {
  private readonly byId = new Map<string, ProjectConfig>()
  private readonly listeners = new Set<(change: ProjectChange) => void>()

  constructor(initial: ProjectConfig[] = []) {
    for (const project of initial) this.insert(project)
  }

  /** En el orden en que entraron. */
  list(): ProjectConfig[] {
    return [...this.byId.values()]
  }

  get(id: string): ProjectConfig | undefined {
    return this.byId.get(id)
  }

  /**
   * La instalación de la GitHub App con la que se habla con `owner/repo`: la del proyecto que lo
   * tiene en su catálogo. Sólo un ámbito de la App tiene instalación, así que un ámbito le gana a un
   * proyecto del YAML con el mismo repo (el YAML actúa con la identidad del runner). Entre dos
   * ámbitos, gana el ámbito `repo` (su board son los issues de ese repo: el repo corre ese flujo,
   * decisión `t187-ambito`) sobre un Project; si no, el primero que entró. En la práctica todos los
   * ámbitos de un repo son de la misma instalación: GitHub instala una App una sola vez por owner.
   * Si ningún ámbito lo lista, la instalación de su cuenta (`owner`), si una sola la reclama: un
   * repo de esa cuenta sólo se lee con ella. Ninguna → `undefined`.
   */
  installationOf(owner: string, repo: string): number | undefined {
    const key = `${owner}/${repo}`.toLowerCase()
    const scopes = this.scopes().filter((project) =>
      project.repos.some((entry) => repoRefOf(entry) === key),
    )
    const owned = scopes.find((project) => project.boardKind === 'issues') ?? scopes[0]
    return owned?.installationId ?? this.installationOfAccount(owner)
  }

  /**
   * Si `owner/repo` se puede tocar con la identidad del runner: es de una cuenta de sus proyectos
   * del YAML (el dueño de su board o de un repo de su catálogo). Sin ámbitos montados, todo (un
   * runner de un solo dueño, como antes). Un repo de una cuenta ajena no recibe el token del
   * runner: con él se llega a los repos del runner (T212).
   */
  runsAsRunner(owner: string, repo: string): boolean {
    if (this.scopes().length === 0) return true
    const account = owner.toLowerCase()
    return this.list().some(
      (project) =>
        project.installationId === undefined &&
        (project.board.owner.toLowerCase() === account ||
          project.repos.some(
            (entry) =>
              (entry.githubOwner ?? '').toLowerCase() === account ||
              repoRefOf(entry) === `${owner}/${repo}`.toLowerCase(),
          )),
    )
  }

  /** La instalación de los ámbitos de `owner` (sus repos o su board); dos distintas, ninguna. */
  private installationOfAccount(owner: string): number | undefined {
    const account = owner.toLowerCase()
    const claimed = new Set(
      this.scopes()
        .filter(
          (project) =>
            project.board.owner.toLowerCase() === account ||
            project.repos.some((entry) => (entry.githubOwner ?? '').toLowerCase() === account),
        )
        .map((project) => project.installationId),
    )
    return claimed.size === 1 ? [...claimed][0] : undefined
  }

  /** Los ámbitos de la App: los proyectos con instalación. */
  private scopes(): Array<ProjectConfig & { installationId: number }> {
    return this.list().filter(
      (project): project is ProjectConfig & { installationId: number } =>
        project.installationId !== undefined,
    )
  }

  add(project: ProjectConfig): void {
    this.insert(project)
    this.emit({ added: project })
  }

  /** `false` si no estaba. */
  remove(id: string): boolean {
    const project = this.byId.get(id)
    if (!project) return false
    this.byId.delete(id)
    this.emit({ removed: project })
    return true
  }

  onChange(listener: (change: ProjectChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private insert(project: ProjectConfig): void {
    if (this.byId.has(project.id)) throw new Error(`el proyecto "${project.id}" ya está registrado`)
    this.byId.set(project.id, project)
  }

  private emit(change: ProjectChange): void {
    for (const listener of this.listeners) listener(change)
  }
}
