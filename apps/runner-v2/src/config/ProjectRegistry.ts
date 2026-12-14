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
