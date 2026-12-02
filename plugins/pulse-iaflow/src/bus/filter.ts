/**
 * El filtro de un suscriptor: qué eventos quiere. Entre campos es Y, dentro de una lista es O y un
 * campo que falta no filtra; `ia-flow.card.*` vale por prefijo. Como el de pulse-githubd. Puro.
 */
import type { Envelope } from './envelope.js'

export type Filter = { types?: string[]; refs?: string[]; repos?: string[] }

const FIELDS = ['types', 'refs', 'repos'] as const

const fail = (message: string) => Object.assign(new Error(message), { code: 'bad_filter' })

export function parseFilter(raw: unknown): Filter {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('filter es un objeto')
  const out: Filter = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!(FIELDS as readonly string[]).includes(k)) throw fail(`filter no tiene ${k}`)
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x))
      throw fail(`filter.${k} es una lista de textos`)
    out[k as (typeof FIELDS)[number]] = v as string[]
  }
  return out
}

const glob = (pattern: string, value: string) =>
  pattern.endsWith('*') ? value.startsWith(pattern.slice(0, -1)) : pattern === value

export function matches(f: Filter, env: Envelope): boolean {
  const any = (list: string[] | undefined, value: string | undefined) =>
    !list || (value !== undefined && list.some((p) => glob(p, value)))
  return any(f.types, env.type) && any(f.refs, env.ref) && any(f.repos, env.repo)
}
