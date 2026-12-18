/**
 * `ProtectedRestore` sobre disco: antes de un subagente con `bash_run` se guarda lo protegido del
 * worktree (`PROTECTED_DIRS`/`PROTECTED_FILES`: `.claude/`, `.github/`, `CLAUDE.md`…) (en cualquier nivel, versionado o ignorado por git:
 * `.claude/settings.local.json` suele estar en `.gitignore`); después, lo que cambió vuelve a como
 * estaba, lo nuevo se borra y lo borrado se recrea. Sin git: que no lo vea git no lo salva. Un
 * symlink se guarda como symlink (su destino), sin seguirlo.
 */
import { lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import {
  PROTECTED_DIRS,
  PROTECTED_FILES,
  type ProtectedEntry,
  type ProtectedRestore,
} from './subagentWrites.js'

/** Lo que no se recorre (fuera de `.claude/`): no lo ejecuta un `claude` y puede ser enorme. */
const SKIP = new Set(['node_modules', '.git', 'dist', '.turbo', '.cache'])
const isProtectedDir = (name: string) => PROTECTED_DIRS.has(name.toLowerCase())
/** Lo que se guarda fuera de una carpeta protegida: un archivo protegido, o una carpeta protegida
 *  que es un symlink (no se recorre). */
const isProtectedEntry = (name: string) =>
  PROTECTED_FILES.has(name.toLowerCase()) || PROTECTED_DIRS.has(name.toLowerCase())

/** Lo que hay en una ruta protegida: un archivo (su contenido) o un symlink (su destino). */
async function describe(path: string): Promise<ProtectedEntry | undefined> {
  const stat = await lstat(path).catch(() => undefined)
  if (!stat) return undefined
  if (stat.isSymbolicLink()) return { kind: 'link', data: await readlink(path) }
  if (stat.isFile()) return { kind: 'file', data: await readFile(path) }
  return undefined
}

/** Las rutas protegidas del worktree (relativas), con lo que hay en cada una. */
async function protectedEntries(dir: string): Promise<Map<string, ProtectedEntry>> {
  const found = new Map<string, ProtectedEntry>()
  const walk = async (current: string, inside: boolean): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!inside && SKIP.has(entry.name)) continue
        await walk(path, inside || isProtectedDir(entry.name))
        continue
      }
      if (!inside && !isProtectedEntry(entry.name)) continue
      const described = await describe(path)
      if (described) found.set(relative(dir, path), described)
    }
  }
  await walk(dir, false)
  return found
}

const sameEntry = (a: ProtectedEntry | undefined, b: ProtectedEntry | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.kind === b.kind &&
  (typeof a.data === 'string' || typeof b.data === 'string'
    ? a.data === b.data
    : Buffer.compare(a.data, b.data) === 0)

/** Recrea `rel` dentro de `dir`. Cada carpeta del camino tiene que ser una carpeta de verdad: un
 *  symlink que el subagente puso en el medio (`a -> /etc`) se borra antes, para no escribir afuera. */
async function recreate(dir: string, rel: string, entry: ProtectedEntry): Promise<void> {
  const parts = rel.split(sep).slice(0, -1)
  let current = dir
  for (const part of parts) {
    current = join(current, part)
    const stat = await lstat(current).catch(() => undefined)
    if (stat && !stat.isDirectory()) await rm(current, { force: true })
  }
  const path = join(dir, rel)
  await rm(path, { force: true, recursive: true })
  await mkdir(dirname(path), { recursive: true })
  if (entry.kind === 'link') await symlink(entry.data as string, path)
  else await writeFile(path, entry.data)
}

export const diskProtectedRestore: ProtectedRestore = {
  async capture(dir) {
    return { entries: await protectedEntries(dir) }
  },

  async restore(dir, before) {
    const touched: string[] = []
    const now = await protectedEntries(dir)
    for (const [rel, entry] of now) {
      const was = before.entries.get(rel)
      if (sameEntry(entry, was)) continue
      touched.push(rel)
      // `now` no entra en carpetas que son symlinks: `rel` no pasa por uno.
      if (was) await recreate(dir, rel, was)
      else await rm(join(dir, rel), { force: true, recursive: true })
    }
    for (const [rel, was] of before.entries) {
      if (now.has(rel)) continue
      touched.push(rel)
      await recreate(dir, rel, was)
    }
    return touched
  },
}
