/**
 * El repo de config de una organización, visto por quien publica un flujo: leer lo que hay en una
 * rama y proponer cambios en una rama NUEVA. No hay forma de escribir en una rama existente: la
 * base sólo se lee, y lo nuevo llega por PR.
 */
import { GithubApiError, type GithubClient } from '@ia-flow/github-api'

/** Un archivo a escribir (`content`) o a borrar (`null`), con su ruta en el repo. */
export interface RepoWrite {
  path: string
  content: string | null
}

export interface ConfigRepo {
  /** El commit en la punta de la rama. */
  head(repo: string, branch: string): Promise<string>
  /** El archivo en ese commit; `undefined` si no está. */
  read(repo: string, path: string, sha: string): Promise<string | undefined>
  /** Un commit con esos cambios sobre `parent`, sin moverle la rama a nadie. */
  commit(repo: string, parent: string, writes: RepoWrite[], message: string): Promise<string>
  /** Una rama nueva en ese commit. Tira si ya existe. */
  branch(repo: string, name: string, sha: string): Promise<void>
  pullRequest(
    repo: string,
    pr: { head: string; base: string; title: string; body: string },
  ): Promise<{ url: string; number: number }>
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** El repo de config en GitHub, con la identidad del cliente (la del runner o la de la App). */
export function githubConfigRepo(github: GithubClient): ConfigRepo {
  const json = <T>(path: string, body?: unknown) =>
    github.requestJson<T>(
      path,
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) },
    )
  return {
    async head(repo, branch) {
      const ref = await json<{ object: { sha: string } }>(
        `/repos/${repo}/git/ref/heads/${encodePath(branch)}`,
      )
      return ref.object.sha
    },
    async read(repo, path, sha) {
      try {
        const file = await json<{ content?: string; encoding?: string; type: string }>(
          `/repos/${repo}/contents/${encodePath(path)}?ref=${sha}`,
        )
        if (file.type !== 'file' || file.content === undefined) return undefined
        return Buffer.from(file.content, 'base64').toString('utf8')
      } catch (error) {
        if (error instanceof GithubApiError && error.status === 404) return undefined
        throw error
      }
    },
    async commit(repo, parent, writes, message) {
      const base = await json<{ tree: { sha: string } }>(`/repos/${repo}/git/commits/${parent}`)
      const tree = await json<{ sha: string }>(`/repos/${repo}/git/trees`, {
        base_tree: base.tree.sha,
        tree: writes.map((write) =>
          write.content === null
            ? { path: write.path, mode: '100644', type: 'blob', sha: null }
            : { path: write.path, mode: '100644', type: 'blob', content: write.content },
        ),
      })
      const commit = await json<{ sha: string }>(`/repos/${repo}/git/commits`, {
        message,
        tree: tree.sha,
        parents: [parent],
      })
      return commit.sha
    },
    async branch(repo, name, sha) {
      await json(`/repos/${repo}/git/refs`, { ref: `refs/heads/${name}`, sha })
    },
    async pullRequest(repo, pr) {
      const created = await json<{ html_url: string; number: number }>(`/repos/${repo}/pulls`, pr)
      return { url: created.html_url, number: created.number }
    },
  }
}
