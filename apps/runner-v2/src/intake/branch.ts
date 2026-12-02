import { defineCapability, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubTaskReader } from '@ia-flow/github-tools'
import { z } from 'zod'

/**
 * El nombre de la rama de una task, como lo hacía ia-flow: `<feat|fix|chore|refactor|docs>/<slug>`
 * a partir del título, sin número ni id — la rama se vincula al issue por API (`link_branch`), no
 * por nombre. Lo propone quien cumpla esta capacidad (el agente `branch-namer`).
 */
export const BRANCH_NAME = defineCapability({
  name: 'branchName',
  description:
    'Propone el nombre de la rama git de una task: `<feat|fix|chore|refactor|docs>/<slug-en-kebab-case>`, sin número de issue.',
  input: z.strictObject({
    title: z.string(),
    description: z.string().describe('El body del issue, recortado.'),
    type: z.string().describe('`functional` o `technical`.'),
  }),
  output: z.strictObject({
    branch: z.string().min(1).describe('Sólo el nombre de la rama.'),
  }),
})

/** Un nombre de git ref válido: minúsculas, alfanuméricos, `/`, `-`, `_`, sin bordes raros, hasta
 *  80 caracteres. Vacío si no queda nada útil. */
export function sanitizeBranchName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/["'`]/g, '')
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/\/-+|-+\//g, '/')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 80)
}

interface TaskRef {
  owner: string
  repo: string
  number: number
}

/**
 * La rama de cada task:
 *
 * - con `branchPrefix` en el proyecto: `<prefijo><número>`, siempre (se la encuentra por nombre);
 * - sin prefijo, como ia-flow: la que ya tiene en su sección "Development" —la de su PR abierto
 *   más viejo (donde están los commits y el review; una rama que subió el agente sin vincular
 *   sólo se ve por su PR) o, si no hay PR, la vinculada al issue—; si no tiene ninguna, la que
 *   propone la capacidad `branchName`
 *   (recordada por issue mientras el proceso vive: hasta que `link_branch` la vincula o se abre el
 *   PR, cada evento de la task ve la misma); sin la capacidad, `task/<n>`.
 *
 *   Sin la rama del PR, un reinicio del runner le pedía otro nombre al modelo y la task terminaba
 *   con dos ramas y dos PRs abiertos (#3522 y #3534).
 *
 *   El nombre propuesto no puede ser el de otra task ni una rama que ya existe en el remoto: dos
 *   tareas hermanas con títulos parecidos recibían la misma rama (crm-claude-agents#200 y #202,
 *   pulse-term T654). Si choca, lleva el número (`<rama>-<n>`); si eso también choca, `task/<n>`.
 */
export class TaskBranches {
  /** Lo propuesto y todavía sin vincular, por task. Compartido entre instancias: el intake se
   *  rearma al recargar la definición y el nombre no tiene que cambiar por eso. */
  private static readonly proposed = new Map<string, string>()

  constructor(
    private readonly reader: GithubTaskReader,
    private readonly prefix: string | undefined,
  ) {}

  /** La rama que la task ya tiene (por prefijo, vinculada al issue o la de su PR), si la tiene. */
  async known(task: TaskRef): Promise<string | undefined> {
    if (this.prefix) return `${this.prefix}${task.number}`
    const [linked] = await this.reader.linkedBranches(task.owner, task.repo, task.number)
    if (linked) TaskBranches.proposed.delete(key(task))
    return linked
  }

  /** Una rama nueva para una task que no tiene. */
  async propose(
    task: TaskRef,
    issue: { title: string; body?: string | null; type: string },
    ctx: PipelineExecutionContext,
  ): Promise<string> {
    const cached = TaskBranches.proposed.get(key(task))
    if (cached) return cached
    const fallback = `task/${task.number}`
    let branch = fallback
    try {
      const proposed = await ctx.capabilities?.invoke(BRANCH_NAME, {
        title: issue.title,
        description: (issue.body ?? '').slice(0, 500),
        type: issue.type,
      })
      branch = sanitizeBranchName(proposed?.branch ?? '') || fallback
    } catch {
      // Un nombre que no se pudo proponer no frena la task: queda el determinístico.
    }
    if (branch !== fallback && (await this.taken(task, branch))) {
      const numbered = `${branch.slice(0, 80 - `-${task.number}`.length)}-${task.number}`
      branch = (await this.taken(task, numbered)) ? fallback : numbered
    }
    TaskBranches.proposed.set(key(task), branch)
    return branch
  }

  /** Si `branch` ya es de otra task de este proceso o existe en el remoto. Si no se puede mirar el
   *  remoto, cuenta como tomada: con el número la rama sigue siendo única. */
  private async taken(task: TaskRef, branch: string): Promise<boolean> {
    const repo = `${task.owner}/${task.repo}#`.toLowerCase()
    for (const [k, b] of TaskBranches.proposed)
      if (b === branch && k.startsWith(repo) && k !== key(task)) return true
    try {
      return await this.reader.branchExists(task.owner, task.repo, branch)
    } catch {
      return true
    }
  }
}

function key({ owner, repo, number }: TaskRef): string {
  return `${owner}/${repo}#${number}`.toLowerCase()
}
