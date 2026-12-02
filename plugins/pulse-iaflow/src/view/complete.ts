/**
 * El autocompletado del campo de la vista Runner (pulse-term T647; el JSON de `search.complete` en docs/plugins.md de
 * pulse-term): con el campo vacío, los «Atajos» con su cuenta (lo que eran los segmentos y el menú de repo); con la
 * palabra bajo el cursor vacía o empezándola, las claves; con una clave y su `:`, sus valores con cuántas tiene cada
 * uno. Cada opción trae el texto entero que queda en el campo y el cursor, en caracteres. Puro.
 */
import type { Config } from '../config.js'
import { type Card, failed } from '../model/cards.js'
import { today } from '../model/format.js'
import type { Snapshot } from '../model/snapshot.js'
import { fold, IS, type Is, KEYS, keyOf, matchCard, parse } from './query.js'

type Opt = { label: string; side?: string; value: string; cursor: number }

const MAX = 8
const FOOT = '↹ completa · ↑↓ elige · esc cierra'

const IS_LABEL: Record<Is, string> = {
  active: 'Activas',
  need: 'Te necesitan',
  running: 'Corriendo',
  nobody: 'Sin nadie',
  queued: 'En cola',
  failed: 'Falló',
  today: 'Hecho hoy',
  epic: 'De una épica',
}

const KEY_HELP: Record<(typeof KEYS)[number], string> = {
  is: 'need, running, nobody, queued, failed, today, epic',
  repo: 'el repo de la card',
  status: 'la etapa: Refine, Refined, Build, Review',
}

/** Cuántas pasan `query` (la vista con eso escrito). */
function count(snap: Snapshot, cfg: Config, now: number, query: string): number {
  const conds = parse(query)
  if (conds.some((c) => c.kind === 'is' && c.is === 'today' && !c.not))
    return snap.done_today.filter((d) => today(new Date(d.at).toISOString(), now)).length
  const failing = conds.some((c) => c.kind === 'is' && c.is === 'failed' && !c.not)
  const base: Card[] = failing
    ? snap.cards.filter(failed)
    : snap.cards.filter((c) => c.status && cfg.stages.includes(c.status))
  return base.filter((c) => matchCard(c, conds, cfg)).length
}

const repos = (snap: Snapshot) =>
  [...new Set(snap.cards.map((c) => c.repo.split('/')[1] ?? c.repo))].sort()

const len = (s: string) => [...s].length

function popover(
  typed: string,
  style: 'keys' | 'typing' | 'values',
  opts: Opt[],
  title?: string,
): Record<string, unknown> | null {
  if (!opts.length) return null
  return {
    ...(title ? { title } : {}),
    typed,
    style,
    options: opts.slice(0, MAX),
    ...(opts.length > MAX ? { more: opts.length - MAX } : {}),
    foot: FOOT,
  }
}

/** El popover para `query` con el cursor en `cursor` (caracteres); `null` si no hay nada que ofrecer. */
export function complete(
  query: string,
  cursor: number,
  snap: Snapshot,
  cfg: Config,
  now: number,
): Record<string, unknown> | null {
  const n = (q: string) => count(snap, cfg, now, q)
  if (!query.trim()) {
    const atajos: Opt[] = (['need', 'running', 'nobody', 'failed', 'today'] as Is[]).map((is) => {
      const text = `is:${is}`
      return {
        label: text,
        side: `${IS_LABEL[is]} · ${n(text)}`,
        value: `${text} `,
        cursor: len(text) + 1,
      }
    })
    for (const r of repos(snap)) {
      const text = `repo:${r}`
      atajos.push({ label: text, side: String(n(text)), value: `${text} `, cursor: len(text) + 1 })
    }
    return popover('', 'keys', atajos, 'Atajos')
  }
  const chars = [...query]
  const at = Math.min(cursor, chars.length)
  if (at < chars.length && !/\s/.test(chars[at] as string)) return null
  let start = at
  while (start > 0 && !/\s/.test(chars[start - 1] as string)) start--
  const head = chars.slice(0, start).join('')
  const rest = chars.slice(at).join('')
  let word = chars.slice(start, at).join('')
  const neg = word.startsWith('-') ? '-' : ''
  word = word.slice(neg.length)
  const put = (ins: string, space: boolean): [string, number] => {
    const sp = space && !/^\s/.test(rest) ? ' ' : ''
    return [`${head}${neg}${ins}${sp}${rest}`, len(head) + neg.length + len(ins) + sp.length]
  }
  const i = word.indexOf(':')
  if (i < 0) {
    const typed = fold(word)
    const opts = KEYS.filter((k) => k.startsWith(typed)).map((k) => {
      const [value, cur] = put(`${k}:`, false)
      return { label: `${k}:`, side: KEY_HELP[k], value, cursor: cur }
    })
    return popover(typed, typed ? 'typing' : 'keys', opts)
  }
  const key = keyOf(fold(word.slice(0, i)))
  if (!key) return null
  const typed = fold(word.slice(i + 1))
  const cands: [string, string][] =
    key === 'is'
      ? IS.map((is) => [is, `${IS_LABEL[is]} · ${n(`is:${is}`)}`])
      : key === 'repo'
        ? repos(snap).map((r) => [r, String(n(`repo:${r}`))])
        : cfg.stages.map((s) => [s, String(n(`status:${s}`))])
  const opts = cands
    .filter(([v]) => fold(v).startsWith(typed) && fold(v) !== typed)
    .map(([v, side]) => {
      const [value, cur] = put(`${key}:${v}`, true)
      return { label: v, side, value, cursor: cur }
    })
  return popover(typed, 'values', opts, { is: 'Es', repo: 'Repo', status: 'Etapa' }[key])
}
