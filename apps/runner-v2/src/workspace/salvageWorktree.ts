/**
 * Lo que un worktree tiene afuera del remoto, guardado en disco antes de borrarlo: los commits que
 * ninguna branch remota trae (`<dest>.bundle`) y los cambios sin commitear, incluidos los archivos
 * nuevos que git no ignora (`<dest>.patch`). Se recupera con `git fetch <dest>.bundle <branch>` y
 * `git apply <dest>.patch`.
 *
 * Tira si git falla: quien lo llama no borra el worktree sin el respaldo.
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ShellRunner } from '@ia-flow/workspace'

/** Guarda el trabajo de `worktree` (en `branch`) junto a `dest`. Devuelve los archivos escritos. */
export async function salvageWorktree(
  shell: ShellRunner,
  worktree: string,
  branch: string,
  dest: string,
): Promise<string[]> {
  const git = async (args: string[]): Promise<string> => {
    const r = await shell.run(['git', ...args], worktree)
    if (r.exitCode !== 0) {
      throw new Error(`git ${args[0]} en ${worktree}: ${(r.stderr || r.stdout).trim()}`)
    }
    return r.stdout.trim()
  }
  mkdirSync(dirname(dest), { recursive: true })
  const saved: string[] = []
  // Sin commits afuera de las remotas, `git bundle` se niega ("empty bundle"): no hay nada que guardar.
  if (Number(await git(['rev-list', '--count', branch, '--not', '--remotes'])) > 0) {
    await git(['bundle', 'create', `${dest}.bundle`, branch, '--not', '--remotes'])
    saved.push(`${dest}.bundle`)
  }
  if ((await git(['status', '--porcelain'])).length > 0) {
    // Sin esto el diff no trae los archivos nuevos. Toca el índice de un worktree que se va a borrar.
    await git(['add', '--all', '--intent-to-add'])
    await git(['diff', '--binary', `--output=${dest}.patch`, 'HEAD'])
    saved.push(`${dest}.patch`)
  }
  return saved
}
