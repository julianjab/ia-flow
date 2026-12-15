import type { ProjectConfig } from './RunnerConfig.js'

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
   * Ningún proyecto con instalación lo tiene → `undefined` (la identidad del runner).
   */
  installationOf(owner: string, repo: string): number | undefined {
    const key = `${owner}/${repo}`.toLowerCase()
    const scopes = this.list().filter(
      (project) =>
        project.installationId !== undefined &&
        project.repos.some(
          (entry) => `${entry.githubOwner ?? ''}/${entry.githubRepo ?? ''}`.toLowerCase() === key,
        ),
    )
    const owned = scopes.find((project) => project.boardKind === 'issues') ?? scopes[0]
    return owned?.installationId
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
