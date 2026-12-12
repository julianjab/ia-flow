/**
 * Publicar un flujo: lo que da su export, llevado a las rutas del repo de config de la
 * organización y comparado con lo que hay en su rama base. Sólo entran los archivos que cambian.
 * La PR sale de una rama nueva y se arma contra el commit que se mostró: si la base se movió desde
 * el preview, no se publica (el diff confirmado ya no sería el de la PR).
 */
import { isAbsolute, posix, relative, resolve, sep } from 'node:path'
import type {
  FlowChange,
  FlowFile,
  FlowPublishPreview,
  FlowPublishResult,
  FlowPublishTarget,
} from '@ia-flow/shared'
import type { ConfigRepo } from './configRepo.js'

/** Lo que escribe un flujo, con las rutas ya en el repo. */
export interface FlowWrites {
  project: string
  files: FlowFile[]
  /** Archivos de la config que el flujo ya no escribe (una tarjeta borrada). */
  removed: string[]
}

export class PublishConflict extends Error {}

/** La PR abierta; el flujo con su destino lo agrega quien lo guarda. */
export type OpenedPr = Omit<FlowPublishResult, 'flow'>

const toPosix = (path: string) => path.split(sep).join('/')

/**
 * De las rutas del export (relativas a la carpeta del proyecto) y las de los archivos que salen
 * (absolutas, en disco) a rutas del repo: la carpeta del `runner.yaml` en el repo + dónde está el
 * proyecto respecto de ella. Una ruta que escapa de la config no se publica.
 */
export function flowWrites(
  target: Pick<FlowPublishTarget, 'path'>,
  local: { root: string; dir: string; project: string },
  files: FlowFile[],
  removed: string[],
): FlowWrites {
  const inRepo = (path: string) => {
    const fromRoot = toPosix(relative(local.root, resolve(local.dir, path)))
    if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      throw new Error(`${path} está fuera de la carpeta de la config`)
    }
    return posix.join(target.path, fromRoot)
  }
  return {
    project: local.project,
    files: files.map((file) => ({ path: inRepo(file.path), content: file.content })),
    removed: removed.map(inRepo),
  }
}

/** Los archivos que cambian contra la base en ese commit: los iguales no entran. */
export async function changesAt(
  repo: ConfigRepo,
  target: FlowPublishTarget,
  sha: string,
  writes: FlowWrites,
): Promise<FlowChange[]> {
  const written = await Promise.all(
    writes.files.map(async (file): Promise<FlowChange | undefined> => {
      const before = await repo.read(target.repo, file.path, sha)
      if (before === file.content) return undefined
      return before === undefined
        ? { path: file.path, status: 'added', after: file.content }
        : { path: file.path, status: 'modified', before, after: file.content }
    }),
  )
  const gone = await Promise.all(
    writes.removed.map(async (path): Promise<FlowChange | undefined> => {
      const before = await repo.read(target.repo, path, sha)
      return before === undefined ? undefined : { path, status: 'removed', before }
    }),
  )
  return [...written, ...gone]
    .filter((change): change is FlowChange => change !== undefined)
    .sort((a, b) => a.path.localeCompare(b.path))
}

export async function previewPublish(
  repo: ConfigRepo,
  target: FlowPublishTarget,
  writes: FlowWrites,
): Promise<FlowPublishPreview> {
  const sha = await repo.head(target.repo, target.base)
  return {
    target,
    project: writes.project,
    base_sha: sha,
    changes: await changesAt(repo, target, sha, writes),
  }
}

/** `ia-flow/<flujo>-<AAAAMMDD-hhmmss>`: siempre una rama nueva. */
export function branchName(flow: string, now: Date): string {
  const slug =
    flow
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'flujo'
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `ia-flow/${slug}-${stamp}`
}

export async function publishFlow(
  repo: ConfigRepo,
  request: { target: FlowPublishTarget; base_sha: string },
  writes: FlowWrites,
  flow: { name: string; now: Date },
): Promise<OpenedPr> {
  const { target } = request
  const head = await repo.head(target.repo, target.base)
  if (head !== request.base_sha) {
    throw new PublishConflict(
      `${target.base} cambió desde que viste el diff: vuelve a mirarlo antes de publicar`,
    )
  }
  const changes = await changesAt(repo, target, head, writes)
  if (!changes.length) throw new PublishConflict('No hay nada que cambiar en la config')
  const branch = branchName(flow.name, flow.now)
  if (branch === target.base) throw new PublishConflict('La rama nueva no puede ser la base')
  const title = `ia-flow: flujo «${flow.name}» (${writes.project})`
  const commit = await repo.commit(
    target.repo,
    head,
    changes.map((change) => ({ path: change.path, content: change.after ?? null })),
    title,
  )
  await repo.branch(target.repo, branch, commit)
  const pr = await repo.pullRequest(target.repo, {
    head: branch,
    base: target.base,
    title,
    body: prBody(flow.name, writes.project, changes),
  })
  return { ...pr, branch }
}

const VERB: Record<FlowChange['status'], string> = {
  added: 'nuevo',
  modified: 'cambia',
  removed: 'sale',
}

function prBody(flow: string, project: string, changes: FlowChange[]): string {
  return [
    `Cambios del flujo «${flow}» en el proyecto \`${project}\`, propuestos desde la web de ia-flow.`,
    '',
    ...changes.map((change) => `- \`${change.path}\` — ${VERB[change.status]}`),
    '',
    'Revisá el diff antes de mergear: el runner toma la config de la rama base.',
  ].join('\n')
}
