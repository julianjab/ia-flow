/**
 * La credencial de los `git` de red, por repo. Quien arma el `WorkspaceManager` puede tener una
 * credencial distinta para cada repo (un runner con varias instalaciones de una GitHub App): cada
 * clone, fetch, push o `ls-remote` le pide el token con el repo de la operación. Este paquete sólo
 * sabe de repos (`owner/repo`), no de quién decide el token.
 *
 * El repo de una operación sobre un directorio (un clone o un worktree) sale de:
 *   1. el directorio de un clone que hizo este manager (`remember`);
 *   2. si no, `remote.origin.url` del directorio: una URL que clonó este manager (`cloneUrl` puede
 *      apuntar a otro lado, p. ej. un repo local en los tests), o una de GitHub (`github.com/o/r`).
 * Sin repo reconocible, el resolver recibe `undefined` y decide él (típicamente, su credencial por
 * defecto). Con un token fijo (o ninguno) no se averigua nada: no hace falta.
 */
import { resolve } from 'node:path'
import type { ShellRunner } from './shell.js'

/** Un repo de GitHub, como lo recibe el resolver de la credencial. */
export interface GitRepoRef {
  owner: string
  repo: string
}

/**
 * El token de `repo`; `undefined` = sin credencial (repo público). `repo` falta cuando no se pudo
 * saber de qué repo es la operación. Una función sin argumentos (`() => auth.getToken()`) también
 * vale: es la misma credencial para todos.
 */
export type GithubTokenResolver = (repo?: GitRepoRef) => Promise<string | undefined>

/** Lo que acepta `WorkspaceManager` en `githubToken`: un string fijo (PAT, tests) o un resolver. */
export type GithubTokenOption = string | GithubTokenResolver

const GITHUB_REMOTE = /github\.com[/:]([^/\s:]+)\/([^/\s]+?)(?:\.git)?\/?$/i

/** `owner/repo` de una URL de GitHub (https, ssh o `git@github.com:o/r.git`); otra, `undefined`. */
export function parseGithubRemote(url: string): GitRepoRef | undefined {
  const m = GITHUB_REMOTE.exec(url.trim())
  return m ? { owner: m[1] as string, repo: m[2] as string } : undefined
}

export class RepoCredentials {
  readonly #shell: ShellRunner
  readonly #resolve: GithubTokenResolver | undefined
  readonly #fixed: string | undefined
  readonly #byPath = new Map<string, GitRepoRef>()
  readonly #byUrl = new Map<string, GitRepoRef>()

  constructor(shell: ShellRunner, token: GithubTokenOption | undefined) {
    this.#shell = shell
    if (typeof token === 'function') this.#resolve = token
    else this.#fixed = token
  }

  /** Un clone que hizo el manager: su directorio y la URL de la que salió son de `repo`. */
  remember(dest: string, url: string, repo: GitRepoRef): void {
    this.#byPath.set(resolve(dest), repo)
    this.#byUrl.set(url, repo)
  }

  /** Los `-c` de git con la credencial de `repo` (ver `authArgs`). */
  async argsFor(repo: GitRepoRef | undefined): Promise<string[]> {
    const token = this.#resolve ? await this.#resolve(repo) : this.#fixed
    return authArgs(token)
  }

  /** Los `-c` de git con la credencial del repo de `cwd` (un clone o un worktree suyo). */
  async argsAt(cwd: string): Promise<string[]> {
    if (!this.#resolve) return authArgs(this.#fixed)
    return this.argsFor(await this.#repoAt(cwd))
  }

  async #repoAt(cwd: string): Promise<GitRepoRef | undefined> {
    const known = this.#byPath.get(resolve(cwd))
    if (known) return known
    const r = await this.#shell.run(['git', 'config', '--get', 'remote.origin.url'], cwd)
    if (r.exitCode !== 0) return undefined
    const url = r.stdout.trim()
    return this.#byUrl.get(url) ?? parseGithubRemote(url)
  }
}

/**
 * Credencial de GitHub como flags `-c` en lugar de embeberla en la URL del
 * remote. `git -c` aplica la config sólo a esa invocación: no toca
 * `.git/config`, así que el token no queda en disco donde un agente con
 * fs.read pueda leerlo. Devuelve `[]` sin token (repos públicos).
 *
 * Queda el token en `argv` durante la ejecución (visible vía `ps`), que es
 * transitorio y de riesgo mucho menor que un secreto persistido; eliminarlo
 * del todo requeriría pasarlo por stdin con un credential helper.
 *
 * El header va scopeado a `https://github.com/` (un remote a otro host no lo
 * recibe) y con `core.hooksPath=/dev/null`: git pasa los `-c` a sus hijos vía
 * `GIT_CONFIG_PARAMETERS`, hooks incluidos, y el clone es compartido con los
 * worktrees de los agentes — un `pre-push` que un agente dejó (ej. husky
 * seteando `core.hooksPath=.husky`) leería el token del entorno. Mismo cierre
 * que `BashRunTool` de `@ia-flow/shell-tools`.
 */
export function authArgs(token: string | undefined): string[] {
  if (!token) return []
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return [
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    `http.https://github.com/.extraHeader=Authorization: Basic ${basic}`,
  ]
}
