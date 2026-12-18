/**
 * Las `git_*` de solo lectura, sin I/O: qué acepta cada input, cómo se arma el argv y con qué env
 * corre git. Lo que ejecuta está en `gitProcess.ts`; la Action, en `actions/GitReadAction.ts`.
 *
 * El modelo nunca escribe un string que git interprete como quiera:
 * - un rev es `HEAD`, `origin/<rama>` o un hash, y se resuelve ANTES a un SHA completo
 *   (`resolveArgs`): `HEAD` y `refs/remotes/origin/<rama>` explícitos, o `--disambiguate`, que mira
 *   sólo objetos. Ningún tag, otro remoto ni `refs/pull/*` llega a resolverse;
 * - una ruta es relativa, sin `..`, sin `-`, `/` ni `:` adelante, y va después de `--` con
 *   `GIT_LITERAL_PATHSPECS=1`;
 * - todo lee objetos (árboles y commits), nunca el worktree ni el índice: ni filtros `clean`, ni un
 *   índice que refrescar.
 */

/** La versión mínima: `--end-of-options` llegó en 2.24. */
export const MIN_GIT_VERSION: readonly [number, number] = [2, 24]

export const GIT_READ_TOOLS = [
  'git_log',
  'git_show',
  'git_diff',
  'git_blame',
  'git_ls_files',
] as const
export type GitReadTool = (typeof GIT_READ_TOOLS)[number]

/** Topes: un pedido no puede pedir más que esto. */
export const GIT_LIMITS = {
  maxCount: 200,
  pattern: 200,
  path: 256,
  blameLines: 2000,
  outputBytes: 64 * 1024,
  timeoutMs: 20_000,
} as const

/** El env de cada git: vacío salvo esto. Nada del runner (`GIT_DIR`, `GIT_SSH_COMMAND`…) pasa. */
export function gitEnv(dir: string): Record<string, string> {
  return {
    // Sólo carpetas del sistema: una del usuario (/usr/local/bin, /opt/homebrew/bin) podría
    // tener otro `git`. El binario mismo va por ruta absoluta (`systemGit`).
    PATH: '/usr/bin:/bin',
    HOME: '/nonexistent',
    LANG: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_LITERAL_PATHSPECS: '1',
    // No subir a buscar otro repo por encima de la copia (el del propio runner, p. ej.).
    GIT_CEILING_DIRECTORIES: parentOf(dir),
  }
}

/** Lo que va antes del subcomando: la config del clone que podría ejecutar algo, neutralizada. */
export const GIT_PREFIX: readonly string[] = [
  '--no-pager',
  ...[
    'core.fsmonitor=false',
    'core.hooksPath=/dev/null',
    'core.pager=cat',
    'core.attributesFile=/dev/null',
    'core.excludesFile=/dev/null',
    'diff.external=',
    'diff.submodule=short',
    'submodule.recurse=false',
    'gc.auto=0',
    'maintenance.auto=false',
    'log.showSignature=false',
    'gpg.program=/nonexistent',
    'gpg.ssh.program=/nonexistent',
    'gpg.x509.program=/nonexistent',
    'protocol.allow=never',
    'color.ui=false',
  ].flatMap((setting) => ['-c', setting]),
]

const HEX = /^[0-9a-f]{7,64}$/
const ORIGIN = /^origin\/([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/
const SUFFIX = /^(.*?)((?:~[0-9]{1,3}|\^)?)$/

/** Un rev que el modelo puede pedir, ya partido: qué resolver y qué sufijo (`~3`, `^`) agregarle. */
export type RevSpec =
  | { kind: 'head'; suffix: string }
  | { kind: 'origin'; branch: string; suffix: string }
  | { kind: 'hash'; prefix: string; suffix: string }

/** `HEAD`, `origin/<rama>` o un hash (7–64 hex), con `~N` o `^` opcional. Tira diciendo por qué no. */
export function parseRev(raw: string): RevSpec {
  const value = raw.trim()
  const fail = (why: string) => new Error(`rev "${raw}": ${why}. Usá HEAD, origin/<rama> o un hash`)
  if (value.length === 0 || value.length > 120) throw fail('vacío o demasiado largo')
  if (value.startsWith('-')) throw fail('no puede empezar con -')
  if (value.includes('..')) throw fail('un rango se pide con `from` y `to`, no con ..')
  const [, base = '', suffix = ''] = SUFFIX.exec(value) ?? []
  if (base === 'HEAD') return { kind: 'head', suffix }
  if (HEX.test(base)) return { kind: 'hash', prefix: base, suffix }
  const origin = ORIGIN.exec(base)
  if (origin) {
    const branch = origin[1] as string
    const bad = branch
      .split('/')
      .some((part) => part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock'))
    if (bad) throw fail('nombre de rama inválido (., .lock)')
    return { kind: 'origin', branch, suffix }
  }
  throw fail('no es un rev permitido')
}

/** Una ruta del repo, relativa y literal. Tira diciendo por qué no. */
export function parsePath(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '')
  const fail = (why: string) => new Error(`ruta "${raw}": ${why}`)
  if (value.length === 0 || value.length > GIT_LIMITS.path) throw fail('vacía o demasiado larga')
  if (/^[-/:]/.test(value)) throw fail('tiene que ser relativa a la raíz del repo')
  if (/[\0\n\r]/.test(value)) throw fail('caracteres no permitidos')
  if (value.split('/').some((part) => part === '..' || part === '.' || part === '')) {
    throw fail('sin segmentos . ni ..')
  }
  return value
}

/** Un patrón de `-S`/`-G`: corto y en una línea (el tope de tiempo corta uno patológico). */
export function parsePattern(raw: string): string {
  if (raw.length === 0 || raw.length > GIT_LIMITS.pattern || /[\0\n\r]/.test(raw)) {
    throw new Error(`patrón: entre 1 y ${GIT_LIMITS.pattern} caracteres, en una línea`)
  }
  return raw
}

/** Una fecha de `since`: `YYYY-MM-DD`. */
export function parseSince(raw: string): string {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(raw)) throw new Error(`since "${raw}": usá YYYY-MM-DD`)
  return raw
}

/** El argv de `rev-parse` que resuelve un rev a un SHA completo, sin pasar por los nombres de ref. */
export function resolveArgs(rev: RevSpec): string[] {
  if (rev.kind === 'head') return ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']
  if (rev.kind === 'origin') {
    return ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${rev.branch}^{commit}`]
  }
  return ['rev-parse', `--disambiguate=${rev.prefix}`]
}

/** Lo que devuelve `resolveArgs` → el SHA, o por qué no (ninguno, ambiguo). */
export function shaFrom(rev: RevSpec, stdout: string): string {
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length !== 1 || !/^[0-9a-f]{40,64}$/.test(lines[0] as string)) {
    const what =
      rev.kind === 'hash' ? rev.prefix : rev.kind === 'origin' ? `origin/${rev.branch}` : 'HEAD'
    throw new Error(
      lines.length > 1
        ? `rev ${what}: ambiguo, pedí más caracteres`
        : `rev ${what}: no existe en la copia`,
    )
  }
  return lines[0] as string
}

/**
 * Lo que prueba que un hash es un commit que se puede leer: un hash corto alcanza cualquier objeto
 * del clone compartido, también las ramas locales de OTRAS tasks sin pushear. Sólo vale si es un
 * commit (`commitArgs`) y lo alcanza HEAD (`isAncestorArgs`, exit 0) o alguna rama de
 * `origin` (`originContainsArgs`, una línea).
 */
export const commitArgs = (sha: string) => ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]
export const isAncestorArgs = (sha: string) => ['merge-base', '--is-ancestor', sha, 'HEAD']
export const originContainsArgs = (sha: string) => [
  'for-each-ref',
  '--count=1',
  '--format=%(refname)',
  `--contains=${sha}`,
  'refs/remotes/origin/',
]

/**
 * El stderr que vuelve al modelo, sin rutas del runner: el directorio de la corrida es `<copia>`;
 * las carpetas conocidas (`prefixes`: el home, el tmp; pueden tener espacios) y cualquier otra
 * ruta absoluta o `file://`, `<ruta>`. Una ruta entre comillas se tapa entera (git las cita);
 * suelta, hasta el primer espacio.
 */
export function scrubStderr(
  text: string,
  dirs: readonly string[],
  prefixes: readonly string[] = [],
): string {
  let out = text
  const longestFirst = (list: readonly string[]) =>
    [...list].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const dir of longestFirst(dirs)) out = out.split(dir).join('<copia>')
  for (const prefix of longestFirst(prefixes)) out = out.split(prefix).join('<ruta>')
  return out
    .replace(/file:\/\/[^\s'"]*/g, '<ruta>')
    .replace(/'\/[^'\n]*'/g, "'<ruta>'")
    .replace(/"\/[^"\n]*"/g, '"<ruta>"')
    .replace(/(^|[\s(=])\/[^\s'"):]+/g, '$1<ruta>')
    .replace(/<(copia|ruta)>\/[^\s'"):]*/g, (match) =>
      match.startsWith('<copia>') ? match : '<ruta>',
    )
}

/** El rev resuelto con su sufijo: `<sha>~3`. Desde acá ningún nombre de ref llega a git. */
export const revArg = (sha: string, rev: RevSpec) => `${sha}${rev.suffix}`

export type Detail = 'oneline' | 'stat' | 'name-only' | undefined

/** El argv (después de `GIT_PREFIX`) de cada tool, con los revs ya resueltos a SHA. */
export const argv = {
  log(o: {
    rev: string
    path?: string
    maxCount: number
    since?: string
    detail?: 'oneline' | 'stat'
    pickaxe?: { kind: 'S' | 'G'; pattern: string }
  }): string[] {
    return [
      'log',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--no-show-signature',
      `--max-count=${Math.min(o.maxCount, GIT_LIMITS.maxCount)}`,
      ...(o.since ? [`--since=${o.since}`] : []),
      ...(o.detail ? [`--${o.detail}`] : []),
      ...(o.pickaxe ? [`-${o.pickaxe.kind}${o.pickaxe.pattern}`] : []),
      '--end-of-options',
      o.rev,
      '--',
      ...(o.path ? [o.path] : []),
    ]
  },
  show(o: { rev: string; path?: string; detail?: 'stat' | 'name-only' }): string[] {
    return [
      'show',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--no-show-signature',
      ...(o.detail ? [`--${o.detail}`] : []),
      '--end-of-options',
      o.path ? `${o.rev}:${o.path}` : o.rev,
    ]
  },
  diff(o: { from: string; to: string; path?: string; detail?: 'stat' | 'name-only' }): string[] {
    return [
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--ignore-submodules=all',
      ...(o.detail ? [`--${o.detail}`] : []),
      '--end-of-options',
      o.from,
      o.to,
      '--',
      ...(o.path ? [o.path] : []),
    ]
  },
  // `blame` no acepta `--end-of-options`; el rev es un SHA de 40 y la ruta va después de `--`.
  // Nunca `--contents`: con el rev obligatorio, lee el blob, no el disco.
  blame(o: { rev: string; path: string; from: number; to: number }): string[] {
    const to = Math.min(o.to, o.from + GIT_LIMITS.blameLines - 1)
    return ['blame', '--no-textconv', '-L', `${o.from},${to}`, o.rev, '--', o.path]
  },
  // El árbol de un commit, no el índice: nada que refrescar ni que escribir. `ls-tree` no tiene
  // `--` (lo tomaría como ruta): lo que sigue al SHA, después de `--end-of-options`, son rutas.
  lsFiles(o: { rev: string; path?: string }): string[] {
    return ['ls-tree', '-r', '--name-only', '--end-of-options', o.rev, ...(o.path ? [o.path] : [])]
  },
}

/** `git version 2.43.0` → si alcanza `MIN_GIT_VERSION`. Falla cerrado si no se entiende. */
export function gitVersionOk(stdout: string): boolean {
  const match = /git version ([0-9]+)\.([0-9]+)/.exec(stdout)
  if (!match) return false
  const [major, minor] = [Number(match[1]), Number(match[2])]
  const [needMajor, needMinor] = MIN_GIT_VERSION
  return major > needMajor || (major === needMajor && minor >= needMinor)
}

function parentOf(dir: string): string {
  const trimmed = dir.replace(/\/+$/, '')
  const cut = trimmed.lastIndexOf('/')
  return cut > 0 ? trimmed.slice(0, cut) : '/'
}
