/**
 * Qué versión pide el lockfile para cada dependencia directa de un repo de Node, y si un
 * `node_modules` la tiene de verdad.
 *
 * El hash del lockfile no alcanza para reusar un `node_modules`: un worktree que cambia de
 * lockfile (un merge de `main` que sube una dependencia) sin reinstalar sigue con el árbol viejo,
 * y al borrarse lo deja como semilla del lockfile NUEVO. Las corridas siguientes copiaban esa
 * semilla creyendo que estaba al día (lh-seller-v2-frontend#5035: `@lahaus-roomie/roomie` 1.171.0
 * instalada con un lock que pide 1.173.0). Acá se compara lo instalado contra el lock.
 *
 * Se verifican las dependencias directas (`dependencies` y `devDependencies` del `package.json`;
 * las `optionalDependencies` pueden faltar con razón): yarn y npm las instalan siempre en la raíz
 * de `node_modules`. Lockfiles soportados: `yarn.lock` (v1 y berry) y `package-lock.json`; con
 * pnpm/bun no hay contra qué comparar y nada se marca como desfasado.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Una dependencia cuyo instalado no es lo que pide el lockfile. `installed` falta si no está. */
export interface StaleDependency {
  name: string
  expected: string
  installed?: string
}

interface Manifest {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

/** Rangos que no resuelven a una versión publicada: el lock no dice nada comparable. */
const LOCAL_PROTOCOLS = ['workspace:', 'link:', 'file:', 'portal:']

/**
 * `nombre → versión` que el lockfile `lockfile` (de `dir`) resuelve para cada dependencia
 * directa. Las que el lock no resuelve (o un lockfile ilegible) quedan afuera.
 */
export function expectedVersions(dir: string, lockfile: string): Map<string, string> {
  const manifest = readJson<Manifest>(join(dir, 'package.json'))
  const content = readText(join(dir, lockfile))
  const expected = new Map<string, string>()
  if (!manifest || content === undefined) return expected
  const resolve = resolverFor(lockfile, content)
  if (!resolve) return expected
  for (const [name, range] of directDependencies(manifest)) {
    if (LOCAL_PROTOCOLS.some((p) => range.startsWith(p))) continue
    const version = resolve(name, range)
    if (version) expected.set(name, version)
  }
  return expected
}

/** Las de `expected` que `nodeModules` no tiene en esa versión. Vacío = al día. */
export function staleDependencies(
  nodeModules: string,
  expected: ReadonlyMap<string, string>,
): StaleDependency[] {
  const stale: StaleDependency[] = []
  for (const [name, version] of expected) {
    const installed = readJson<{ version?: string }>(
      join(nodeModules, name, 'package.json'),
    )?.version
    if (installed !== version) stale.push({ name, expected: version, installed })
  }
  return stale
}

/** `a@1.0.0 (lock pide 1.1.0), b (falta; lock pide 2.0.0)` — para el aviso al agente y la traza. */
export function describeStale(stale: readonly StaleDependency[], max = 3): string {
  const shown = stale
    .slice(0, max)
    .map((s) =>
      s.installed
        ? `${s.name}@${s.installed} (el lock pide ${s.expected})`
        : `${s.name} (falta; el lock pide ${s.expected})`,
    )
  const rest = stale.length - shown.length
  return rest > 0 ? `${shown.join(', ')} y ${rest} más` : shown.join(', ')
}

function directDependencies(manifest: Manifest): [string, string][] {
  return Object.entries({ ...manifest.devDependencies, ...manifest.dependencies })
}

type Resolver = (name: string, range: string) => string | undefined

function resolverFor(lockfile: string, content: string): Resolver | undefined {
  if (lockfile === 'yarn.lock') {
    const entries = parseYarnLock(content)
    return (name, range) =>
      entries.get(`${name}@${range}`) ??
      (range.includes(':') ? undefined : entries.get(`${name}@npm:${range}`))
  }
  if (lockfile === 'package-lock.json') {
    const lock = parseJson<{
      packages?: Record<string, { version?: string }>
      dependencies?: Record<string, { version?: string }>
    }>(content)
    if (!lock) return undefined
    return (name) =>
      lock.packages?.[`node_modules/${name}`]?.version ?? lock.dependencies?.[name]?.version
  }
  return undefined
}

/**
 * `especificador → versión` de un `yarn.lock`. v1: `"a@^1", a@~1.2:` + `  version "1.2.3"`;
 * berry: `"a@npm:^1, a@npm:~1.2":` + `  version: 1.2.3`.
 */
export function parseYarnLock(content: string): Map<string, string> {
  const entries = new Map<string, string>()
  let keys: string[] = []
  for (const line of content.split('\n')) {
    if (line === '' || line.startsWith('#')) continue
    if (!line.startsWith(' ')) {
      keys = line
        .replace(/:\s*$/, '')
        .split(',')
        .map((k) => k.trim().replace(/^"|"$/g, ''))
        .filter(Boolean)
      continue
    }
    const m = /^ {2}version:? "?([^"\s]+)"?\s*$/.exec(line)
    if (m?.[1]) {
      for (const key of keys) entries.set(key, m[1])
      keys = []
    }
  }
  return entries
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

function readJson<T>(path: string): T | undefined {
  const text = readText(path)
  return text === undefined ? undefined : parseJson<T>(text)
}

function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}
