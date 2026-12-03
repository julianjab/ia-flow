/**
 * Dónde abre «⤓ Aquí» la sesión local de una card (pulse-term T685): el checkout del repo de la card,
 * no `claim_cwd`. Se busca como pulse-github (T517): primero una sesión abierta en ese repo que no
 * sea un worktree (`meta.git` de los paneles, que anota el hook de Claude), después lo que se vio así
 * antes (`dirs.json`, para cuando esa sesión ya se cerró) y después `[github] work_dirs` de la config
 * de pulse-term. Sin nada de eso, `claim_cwd` queda de respaldo.
 *
 * Además dice si Claude Code ya confía en la carpeta (`projects[<dir>].hasTrustDialogAccepted` en
 * `~/.claude.json`, ella o una de arriba): si no, la sesión arrancaría en «trust this folder?» y la
 * card no le llegaría. Puro: lo que lee archivos y marca la confianza está en `daemon/claim-dirs.ts`.
 */
import { dirname, resolve } from 'node:path'

import type { Pane } from './custodia.js'

/** `dueño/repo` en minúsculas → la carpeta. */
export type Dirs = Record<string, string>

/** La carpeta de un repo y si Claude Code ya confía en ella. */
export type ClaimDir = { dir: string; trusted: boolean }

const key = (repo: string) => repo.trim().toLowerCase()

/** `dueño/repo` de un remote de GitHub (https, ssh o `git@`); `null` si no es de GitHub. */
export function repoOfRemote(url: string): string | null {
  const m = url
    .trim()
    .match(
      /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
    )
  return m ? `${m[1]}/${m[2]}` : null
}

/** El repo de una carpeta de `meta.git`: el de `origin`, o el único de GitHub. */
function repoOfGit(g: Record<string, unknown>): string | null {
  const remotes = (Array.isArray(g.remotes) ? g.remotes : []).filter(
    (r): r is [string, string] =>
      Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string',
  )
  const origin = remotes.find(([name]) => name === 'origin')
  if (origin) return repoOfRemote(origin[1])
  const gh = remotes.map(([, url]) => repoOfRemote(url)).filter((r): r is string => !!r)
  return gh.length === 1 ? (gh[0] as string) : null
}

/**
 * Los checkouts principales que se ven en los paneles: de cada repo, la carpeta (no worktree) leída
 * más tarde.
 */
export function checkoutsOf(panes: Pane[]): Dirs {
  const best: Record<string, { dir: string; at: number }> = {}
  for (const c of panes.flatMap(gitOf).map(checkoutOf)) {
    if (!c) continue
    const prev = best[c.repo]
    if (!prev || c.at > prev.at) best[c.repo] = { dir: c.dir, at: c.at }
  }
  return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.dir]))
}

/** Las carpetas de `meta.git` de un panel, de todos sus owners. */
function gitOf(p: Pane): Record<string, unknown>[] {
  const metas = [p.meta ?? {}, ...Object.values(p.owners ?? {}).map((o) => o?.meta ?? {})]
  return metas.flatMap((m) =>
    Array.isArray(m.git) ? (m.git as unknown[]).filter((g) => !!g && typeof g === 'object') : [],
  ) as Record<string, unknown>[]
}

/** Una carpeta de `meta.git` como checkout principal de un repo; `null` si es un worktree o no es de GitHub. */
function checkoutOf(g: Record<string, unknown>): { repo: string; dir: string; at: number } | null {
  if (g.worktree === true) return null
  const dir = typeof g.path === 'string' ? g.path.replace(/\/+$/, '') : ''
  const repo = repoOfGit(g)
  if (!dir || !repo) return null
  return { repo: key(repo), dir, at: typeof g.at === 'number' ? g.at : 0 }
}

/** `[github] work_dirs` del TOML de pulse-term (la carpeta que Julián eligió para cada repo). */
export function workDirsOf(toml: string): Dirs {
  try {
    const parsed = Bun.TOML.parse(toml) as { github?: { work_dirs?: Record<string, unknown> } }
    const raw = parsed.github?.work_dirs ?? {}
    return Object.fromEntries(
      Object.entries(raw)
        .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].startsWith('/'))
        .map(([k, v]) => [key(k), v]),
    )
  } catch {
    return {}
  }
}

/** Las fuentes, en orden: lo que se ve ahora, lo que se vio antes y `work_dirs`. */
export function dirFor(repo: string, sources: Dirs[]): string | null {
  for (const s of sources) {
    const d = s[key(repo)]
    if (d) return d
  }
  return null
}

/** Si Claude Code confía en `dir` o en una carpeta de arriba (`projects` de `~/.claude.json`). */
export function trusted(config: unknown, dir: string): boolean {
  const projects = (config as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> })
    ?.projects
  if (!projects || typeof projects !== 'object') return false
  let d = resolve(dir)
  for (;;) {
    if (projects[d]?.hasTrustDialogAccepted === true) return true
    const up = dirname(d)
    if (up === d) return false
    d = up
  }
}

/** La carpeta de una card: la de su repo, si se conoce. */
export const claimDirOf = (dirs: Record<string, ClaimDir> | undefined, repo: string) =>
  dirs?.[key(repo)]
