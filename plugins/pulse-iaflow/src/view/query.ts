/**
 * Lo que se escribe en el campo de la vista Runner (pulse-term T647, docs/plugins.md de pulse-term, «La forma del
 * campo»), que reemplaza a los segmentos Activas · Falló · Hoy y al menú de repo. La misma forma que el campo de
 * GitHub y el de Tareas: `clave:valor`, `-` niega, comillas para un valor con espacios, una palabra busca en el título
 * y un número va a `#n`; vacío es Activas. Claves: `is:` (`active`, `failed`, `today`, `epic`, `need`, `running`,
 * `nobody`, `queued`), `repo:`, `status:` (una etapa) y `session:` (las cards de una sesión de pulse-term, T708:
 * `pulse/sessions.ts`); con alias en español. `words` y `term` repiten los de
 * `plugins::query` de pulse-term, con los mismos casos en los tests. Puro.
 */
import type { Config } from '../config.js'
import { ballOf, type Card, failed } from '../model/cards.js'
import { inSession, type Sessions, sessionRefs } from '../pulse/sessions.js'

/** Las palabras de `text`: separadas por espacios salvo entre comillas, que no quedan. */
export function words(text: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (const c of text) {
    if (c === '"') quoted = !quoted
    else if (/\s/.test(c) && !quoted) {
      if (cur) out.push(cur)
      cur = ''
    } else cur += c
  }
  if (cur) out.push(cur)
  return out
}

export type Term = { not: boolean; key?: string; value: string }

/** Una palabra leída: `-` delante niega; `clave:valor` con la clave en minúsculas. */
export function term(word: string): Term {
  const not = word.startsWith('-') && word.length > 1
  const body = not ? word.slice(1) : word
  const i = body.indexOf(':')
  return i > 0
    ? { not, key: body.slice(0, i).toLowerCase(), value: body.slice(i + 1) }
    : { not, value: body }
}

/** Minúsculas y sin tildes. */
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

export type Is = 'active' | 'failed' | 'today' | 'epic' | 'need' | 'running' | 'nobody' | 'queued'

/** Los valores de `is:` en inglés, en el orden del autocompletado, y sus alias. */
export const IS: Is[] = ['active', 'need', 'running', 'nobody', 'queued', 'failed', 'today', 'epic']
const IS_ALIAS: Record<string, Is> = {
  activa: 'active',
  activas: 'active',
  fallo: 'failed',
  hoy: 'today',
  epica: 'epic',
  toca: 'need',
  corre: 'running',
  nadie: 'nobody',
  cola: 'queued',
}
const KEY_ALIAS: Record<string, string> = { es: 'is', estado: 'status', sesion: 'session' }

export const KEYS = ['is', 'repo', 'status', 'session'] as const

export type Cond =
  | { kind: 'is'; is: Is; not: boolean }
  | { kind: 'repo' | 'status' | 'word'; value: string; not: boolean }
  | { kind: 'num'; n: number; not: boolean }
  /** `session:<sel>`: los refs de esa sesión (vacío si no está). */
  | { kind: 'session'; value: string; refs: Set<string>; not: boolean }

/** La clave en inglés (`estado` → `status`); `undefined` si no es una. */
export function keyOf(k: string): (typeof KEYS)[number] | undefined {
  const key = KEY_ALIAS[fold(k)] ?? k
  return (KEYS as readonly string[]).includes(key) ? (key as (typeof KEYS)[number]) : undefined
}

export function isOf(v: string): Is | undefined {
  const f = fold(v)
  return (IS as string[]).includes(f) ? (f as Is) : IS_ALIAS[f]
}

/**
 * Lo escrito, leído. Una clave que no se conoce es una palabra; una a medio escribir (`repo:`) no filtra. `sessions`:
 * los paneles de pulse-termd y el del foco, para `session:`; sin ellos, ninguna card es de una sesión.
 */
export function parse(text: string, sessions?: Sessions): Cond[] {
  return words(text).flatMap((w) => condOf(term(w), sessions) ?? [])
}

/** Una palabra leída como condición; `null` si no filtra todavía. */
function condOf(t: Term, sessions?: Sessions): Cond | null {
  const key = t.key ? keyOf(t.key) : undefined
  if (key && !t.value) return null
  if (key === 'session')
    return { kind: 'session', value: t.value, refs: sessionRefs(t.value, sessions), not: t.not }
  const is = key === 'is' ? isOf(t.value) : undefined
  if (is) return { kind: 'is', is, not: t.not }
  if (key === 'repo' || key === 'status') return { kind: key, value: fold(t.value), not: t.not }
  const body = t.key ? `${t.key}:${t.value}` : t.value
  const num = /^[#t]?(\d+)$/i.exec(body)
  return num
    ? { kind: 'num', n: Number(num[1]), not: t.not }
    : { kind: 'word', value: fold(body), not: t.not }
}

/** Si lo escrito pide sólo lo de siempre (vacío o `is:active`): la vista con épicas y, ancha, el tablero. */
export function plain(conds: Cond[]): boolean {
  return conds.every((c) => c.kind === 'is' && c.is === 'active' && !c.not)
}

/** El conjunto del que se parte: Hoy con `is:today`, Falló con `is:failed`; si no, las activas. */
export function domainOf(conds: Cond[]): 'today' | 'failed' | 'active' {
  const pos = (is: Is) => conds.some((c) => c.kind === 'is' && c.is === is && !c.not)
  return pos('today') ? 'today' : pos('failed') ? 'failed' : 'active'
}

const repoName = (repo: string) => fold(repo.split('/')[1] ?? repo)

function isCard(c: Card, is: Is, cfg: Config): boolean {
  const who = ballOf(c).who
  switch (is) {
    case 'active':
      return !!c.status && cfg.stages.includes(c.status)
    case 'failed':
      return failed(c)
    case 'today':
      return false
    case 'epic':
      return !!c.epic
    case 'need':
      return who === 'you'
    case 'running':
      return who === 'runner' || who === 'ci'
    case 'nobody':
      return who === 'nobody'
    case 'queued':
      return who === 'queue'
  }
}

/** Si la card cumple todo lo escrito (`is:today` lo resuelve el conjunto, `domainOf`). */
export function matchCard(c: Card, conds: Cond[], cfg: Config): boolean {
  return conds.every((q) => {
    let ok: boolean
    switch (q.kind) {
      case 'is':
        if (q.is === 'today') return true
        ok = isCard(c, q.is, cfg)
        break
      case 'repo':
        ok = repoName(c.repo).startsWith(q.value) || fold(c.repo).startsWith(q.value)
        break
      case 'status':
        ok = fold(c.status ?? '').startsWith(q.value)
        break
      case 'num':
        ok = c.number === q.n
        break
      case 'word':
        ok = fold(c.title).includes(q.value) || fold(c.ref).includes(q.value)
        break
      case 'session':
        ok = inSession(q.refs, c)
        break
    }
    return ok !== q.not
  })
}

/** Lo mismo para una de «Hecho hoy», que sólo tiene ref y título. */
export function matchDone(d: { ref: string; title: string }, conds: Cond[]): boolean {
  return conds.every((q) =>
    q.kind === 'is' ? q.is !== 'today' || !q.not : doneHas(d, q) !== q.not,
  )
}

/** Si una de «Hecho hoy» cumple `q` (sin negar); no tiene etapa. */
function doneHas(d: { ref: string; title: string }, q: Exclude<Cond, { kind: 'is' }>): boolean {
  switch (q.kind) {
    case 'repo':
      return repoName(d.ref.split('#')[0] ?? '').startsWith(q.value)
    case 'num':
      return d.ref.endsWith(`#${q.n}`)
    case 'word':
      return fold(d.title).includes(q.value) || fold(d.ref).includes(q.value)
    case 'session':
      return inSession(q.refs, d)
    case 'status':
      return false
  }
}
