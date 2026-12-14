/**
 * Quién es dueño de un cambio, en funciones puras: el parseo de un CODEOWNERS (la regla que
 * matchea más abajo gana, como en GitHub) y el ranking que junta esos dueños con los autores del
 * código que se toca (blame o commits recientes). El I/O vive en `SuggestOwnersAction`.
 */

export type OwnerKind = 'user' | 'team'

export interface CodeOwner {
  login: string
  kind: OwnerKind
}

export interface CodeOwnersRule {
  pattern: string
  owners: CodeOwner[]
  matches: (path: string) => boolean
}

/** Dónde busca GitHub el CODEOWNERS, en su orden: el primero que existe es el que vale. */
export const CODEOWNERS_LOCATIONS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']

/** `@login` es una persona y `@org/equipo` un equipo; los emails no se pueden asignar: fuera. */
function ownerOf(token: string): CodeOwner | undefined {
  if (!token.startsWith('@')) return undefined
  const login = token.slice(1)
  if (!login) return undefined
  return { login, kind: login.includes('/') ? 'team' : 'user' }
}

const escapeRegExp = (text: string) => text.replace(/[.+^${}()|[\]\\]/g, '\\$&')

/** Los comodines de un glob como regex: `**` cruza carpetas; `*` y `?`, no. */
const globToSource = (glob: string) =>
  glob
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?'
      if (part === '**') return '.*'
      if (part === '*') return '[^/]*'
      if (part === '?') return '[^/]'
      return escapeRegExp(part)
    })
    .join('')

/**
 * Un patrón de CODEOWNERS como regex, con la sintaxis de `.gitignore` que GitHub soporta: sin `/`
 * (salvo al final) matchea en cualquier nivel; con `/` adelante o en el medio, desde la raíz; un
 * patrón que nombra una carpeta cubre todo lo que tiene adentro, salvo `dir/*`, que sólo cubre
 * los archivos de ese nivel.
 */
export function patternToRegExp(pattern: string): RegExp {
  let body = pattern
  const dirOnly = body.endsWith('/')
  if (dirOnly) body = body.slice(0, -1)
  const anchored = body.startsWith('/') || body.includes('/')
  if (body.startsWith('/')) body = body.slice(1)
  const shallow = body.endsWith('/*')
  const prefix = anchored ? '^' : '^(?:.*/)?'
  const suffix = dirOnly ? '/.*$' : shallow ? '$' : '(?:/.*)?$'
  return new RegExp(prefix + globToSource(body) + suffix)
}

/** Las reglas de un CODEOWNERS, en el orden del archivo. Una regla sin dueños también cuenta: deja
 *  sin dueño lo que matchea (pisa a las de arriba). */
export function parseCodeOwners(text: string): CodeOwnersRule[] {
  const rules: CodeOwnersRule[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim()
    if (!line) continue
    const [pattern, ...tokens] = line.split(/\s+/)
    if (!pattern) continue
    const regex = patternToRegExp(pattern)
    rules.push({
      pattern,
      owners: tokens.map(ownerOf).filter((owner): owner is CodeOwner => owner !== undefined),
      matches: (path) => regex.test(path.replace(/^\/+/, '')),
    })
  }
  return rules
}

/** La regla que manda sobre `path`: la última que matchea. */
export function ruleFor(rules: CodeOwnersRule[], path: string): CodeOwnersRule | undefined {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i] as CodeOwnersRule
    if (rule.matches(path)) return rule
  }
  return undefined
}

/** Los bots no son dueños: ni los `[bot]` de las Apps ni los que GitHub marca `Bot`. */
export const isBot = (login: string, type?: string) => type === 'Bot' || /\[bot\]$/i.test(login)

/** Cuánto del código de una ruta es de cada autor: la parte de líneas (blame) o de commits
 *  recientes, de 0 a 1. `source` dice de dónde salió, para el `why`. */
export interface PathAuthorship {
  path: string
  source: 'blame' | 'commits'
  shares: Record<string, number>
}

export interface SuggestedOwner {
  login: string
  kind: OwnerKind
  why: string[]
}

const pct = (share: number) => `${Math.round(share * 100)}%`

/**
 * Los dueños sugeridos, de más a menos fuertes: primero los de CODEOWNERS (por cuántas de las
 * rutas cubren y, a igualdad, por cuánto del código escribieron), después los autores que no están
 * en CODEOWNERS (por su parte del código, sumada entre las rutas).
 */
export function rankOwners(
  rules: CodeOwnersRule[],
  paths: string[],
  authorship: PathAuthorship[],
  limit: number,
): SuggestedOwner[] {
  interface Entry {
    login: string
    kind: OwnerKind
    owned: string[]
    authored: number
    why: string[]
  }
  const entries = new Map<string, Entry>()
  const entry = (login: string, kind: OwnerKind) => {
    const key = login.toLowerCase()
    let found = entries.get(key)
    if (!found) {
      found = { login, kind, owned: [], authored: 0, why: [] }
      entries.set(key, found)
    }
    return found
  }

  for (const path of paths) {
    const rule = ruleFor(rules, path)
    for (const owner of rule?.owners ?? []) entry(owner.login, owner.kind).owned.push(path)
  }
  for (const entryOwned of entries.values()) {
    const rule = ruleFor(rules, entryOwned.owned[0] as string)
    entryOwned.why.push(
      `CODEOWNERS (${rule?.pattern}): ${entryOwned.owned.length} de ${paths.length} rutas`,
    )
  }
  for (const { path, source, shares } of authorship) {
    for (const [login, share] of Object.entries(shares)) {
      if (share <= 0) continue
      const found = entry(login, 'user')
      found.authored += share
      found.why.push(
        `${source === 'blame' ? 'blame' : 'commits recientes'}: ${pct(share)} de ${path}`,
      )
    }
  }

  return [...entries.values()]
    .sort((a, b) => b.owned.length - a.owned.length || b.authored - a.authored)
    .slice(0, limit)
    .map(({ login, kind, why }) => ({ login, kind, why }))
}

/** La parte de cada autor entre `weights` (líneas o commits por login), sin bots. */
export function sharesOf(weights: Array<{ login: string; weight: number; type?: string }>) {
  const totals: Record<string, number> = {}
  let sum = 0
  for (const { login, weight, type } of weights) {
    if (isBot(login, type) || weight <= 0) continue
    totals[login] = (totals[login] ?? 0) + weight
    sum += weight
  }
  if (sum === 0) return {}
  return Object.fromEntries(Object.entries(totals).map(([login, w]) => [login, w / sum]))
}
