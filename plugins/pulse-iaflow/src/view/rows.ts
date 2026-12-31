/**
 * Una card del runner como fila del kit de vistas de pulse-term (SPEC 33, «Filas» y «Acciones»):
 * la pelota como chip, el costo, el tiempo en la etapa, sus acciones (sólo las que el runner ofrece
 * ahora) y, abierta, por qué no corrió, sus ejecuciones y lo último que dijo el agente (SPEC-39 §3).
 * Puro.
 */
import type { ExecutionSummary } from '@ia-flow/shared'

import type { Config } from '../config.js'
import { type Ball, ballOf, type Card, failed, short, streak } from '../model/cards.js'
import { ago, clip, hhmm, span, usd } from '../model/format.js'
import { type ClaimDir, claimDirOf } from '../pulse/dirs.js'

export const BIN = '<bin>'

export type Ctx = {
  now: number
  cfg: Config
  explains: Record<string, string>
  /** Por qué no se pregunta el merge de una card que lo espera. */
  holds?: Record<string, string>
  /** La carpeta de cada repo para «⤓ Aquí» (`pulse/dirs.ts`); sin ella, `claim_cwd`. */
  dirs?: Record<string, ClaimDir>
}

/** Lo que recibe Claude al tomar la card en local. */
export const claimPrompt = (ref: string) => `/ai-development-flow:aiflow-orchestrate ${ref}`

/**
 * Cómo abre «⤓ Aquí» la sesión con la card: en el checkout del repo; si Claude Code todavía no confía
 * en esa carpeta, por `pulse-iaflow claim`, que la marca antes de arrancar Claude (si no, la sesión
 * se queda en «trust this folder?»). Sin checkout conocido, en `claim_cwd`.
 */
export function claimSpawn(c: Card, ctx: Ctx, name: string): Record<string, unknown> {
  const at = claimDirOf(ctx.dirs, c.repo)
  const argv = ['claude', claimPrompt(c.ref)]
  if (!at) return { argv, cwd: ctx.cfg.claim_cwd, name }
  if (at.trusted) return { argv, cwd: at.dir, name }
  return { argv: [BIN, 'claim', c.ref, at.dir], cwd: at.dir, name }
}

const chipStyle = (b: Ball) =>
  b.who === 'you' ? 'accent' : b.who === 'nobody' ? 'dashed' : 'plain'

/** El tiempo en la etapa, en `warn` pasado el tope de la columna. */
export function stageWord(c: Card, ctx: Ctx): { text: string; tone?: string } {
  const ms = ctx.now - Date.parse(c.since)
  const limit = ctx.cfg.stage_limit_min[c.status ?? ''] ?? Number.POSITIVE_INFINITY
  return { text: span(ms), ...(ms > limit * 60_000 ? { tone: 'warn' } : {}) }
}

const action = (ref: string, id: string, extra: string[] = []) => [BIN, 'action', ref, id, ...extra]

/** Las acciones de la card, en el orden de SPEC-39 §3 y sólo las que aplican. */
export function cardActions(c: Card, ball: Ball, ctx: Ctx): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const has = (id: string) => c.actions.includes(id)
  const s = short(c.ref)
  if (ball.ask === 'merge' && has('merge'))
    out.push({
      id: 'merge',
      label: 'Mergear…',
      glyph: '⇢',
      tone: 'ok',
      primary: true,
      place: ['hover', 'detail', 'menu'],
      argv: action(c.ref, 'merge'),
      confirm: {
        text: `¿Mergear ${s} a main? Squash, y se borra la rama.`,
        button: 'Mergear',
      },
      progress: 'Mergeando…',
      ok: 'Mergeado ✓',
    })
  if (ball.ask === 'prd' && has('approve_prd'))
    out.push({
      id: 'approve_prd',
      label: 'Aprobar',
      glyph: '✓',
      tone: 'ok',
      primary: true,
      place: ['hover', 'detail', 'menu'],
      argv: action(c.ref, 'approve_prd'),
      progress: 'Aprobando…',
      ok: 'Aprobado ✓',
    })
  if (ball.ask === 'prd' && has('back_to_refine'))
    out.push({
      id: 'back_to_refine',
      label: 'Pedir cambios…',
      place: ['menu'],
      input: { kind: 'text', label: 'Qué cambiarías del PRD', lines: 3 },
      argv: action(c.ref, 'back_to_refine', ['--comment', '{value}']),
      progress: 'Devolviendo…',
    })
  if ((ball.ask === 'doubt' || ball.ask === 'prerequisite') && has('answer_and_unblock'))
    out.push({
      id: 'answer_and_unblock',
      label: 'Contestar…',
      glyph: '↩',
      primary: true,
      place: ['hover', 'detail', 'menu'],
      input: { kind: 'text', label: 'Tu respuesta al agente', lines: 3 },
      argv: action(c.ref, 'answer_and_unblock', ['--comment', '{value}']),
      progress: 'Contestando…',
      ok: 'Contestado ✓',
    })
  const rerun = c.status === 'Review' ? 'rerun_review' : 'rerun_stage'
  if (has(rerun))
    out.push({
      id: rerun,
      label: c.status === 'Review' ? '↻ Review' : '↻ Etapa',
      place: ['menu'],
      argv: action(c.ref, rerun),
      progress: 'Relanzando…',
    })
  if (has('retry'))
    out.push({
      id: 'retry',
      label: '⟲ Reintentar',
      place: failed(c) ? ['hover', 'detail', 'menu'] : ['detail', 'menu'],
      argv: action(c.ref, 'retry'),
      progress: 'Reintentando…',
      ok: 'Reintentando ✓',
    })
  if (ball.who !== 'local')
    out.push({
      id: 'claim',
      label: '⤓ Aquí',
      place: ['detail', 'menu'],
      spawn: claimSpawn(c, ctx, `${s} aquí`),
    })
  if (c.pr)
    out.push({ id: 'pr', label: `PR #${c.pr.number} ↗`, place: ['detail', 'menu'], open: c.pr.url })
  out.push({ id: 'card', label: 'Card ↗', place: ['detail', 'menu'], open: c.url, sep: true })
  if (has('stop'))
    out.push({
      id: 'stop',
      label: '■ Parar',
      tone: 'bad',
      place: ['menu'],
      argv: action(c.ref, 'stop'),
      confirm: { text: `¿Parar al agente de ${s}?`, button: 'Parar', tone: 'bad' },
      progress: 'Parando…',
    })
  return limitPlaces(out)
}

/** Hasta 3 en hover y 4 en el detalle (SPEC 33): las de más se quedan sólo en el menú. */
function limitPlaces(actions: Record<string, unknown>[]): Record<string, unknown>[] {
  const left: Record<string, number> = { hover: 3, detail: 4 }
  return actions.map((a) => {
    const place = (a.place as string[]).filter((p) => {
      if (!(p in left)) return true
      if ((left[p] as number) <= 0) return false
      left[p] = (left[p] as number) - 1
      return true
    })
    return { ...a, place: place.length ? place : ['menu'] }
  })
}

function runLine(r: ExecutionSummary, cfg: Config): string {
  const ok = r.status === 'done' && !r.failure
  const mark = r.status === 'superseded' ? '·' : ok ? '✓' : r.status === 'running' ? '▶' : '✗'
  const what =
    r.status === 'superseded' ? `salteada: ${r.close_reason ?? 'superseded'}` : (r.exit ?? r.status)
  const took = r.closed_at ? span(Date.parse(r.closed_at) - Date.parse(r.started_at)) : 'corriendo'
  const parts = [`${hhmm(r.started_at)} ${mark} ${what}`, r.agent_id ?? r.pipeline_id, took]
  if (r.cost?.usd !== undefined) parts.push(usd(r.cost.usd))
  else if (r.cost?.subscription) parts.push('suscripción')
  if (cfg.trace_url && r.trace_id)
    parts.push(`traza ${cfg.trace_url.replace('{trace_id}', r.trace_id)}`)
  return `- ${parts.join(' · ')}`
}

/** El detalle de una card abierta (el formato de texto de SPEC 29: rótulos, listas, URLs). */
export function cardDetail(c: Card, ball: Ball, ctx: Ctx): string {
  const out: string[] = []
  const still = ball.who !== 'runner' && ball.who !== 'ci'
  const why = ctx.explains[c.ref]
  if (still && why) out.push('Por qué no corrió:', why, '')
  const runs = (c.runs ?? [c.live, c.last].filter((r): r is ExecutionSummary => !!r)).slice(0, 8)
  if (runs.length) {
    const total = c.runs?.length ?? runs.length
    out.push(`Ejecuciones · ${total} · ${usd(c.cost_usd)}:`)
    for (const r of runs) out.push(runLine(r, ctx.cfg))
    out.push('')
  }
  if (c.agent_said) {
    const when = c.last?.closed_at ? ` · ${hhmm(c.last.closed_at)}` : ''
    out.push(`Lo último que dijo el agente${when}:`, `«${clip(c.agent_said, 360)}»`)
  }
  return out.join('\n').trim().slice(0, 4000)
}

/** La fila de una card en Activas (y en el tablero). */
export function cardRow(c: Card, ctx: Ctx, epicChip?: string): Record<string, unknown> {
  const ball = ballOf(c)
  const chips: Record<string, string>[] = [{ text: ball.chip, style: chipStyle(ball) }]
  if (epicChip) chips.push({ text: epicChip, style: 'plain' })
  // en Runner el merge que no se pregunta se ve igual, con lo que le falta
  const hold = ball.ask === 'merge' || ball.ask === 'prd' ? ctx.holds?.[c.ref] : undefined
  const what = hold ? `${ball.text} · sin preguntarte: ${hold}` : ball.text
  const sub = c.cost_usd > 0 ? `${what} · ${usd(c.cost_usd)}` : what
  const detail = cardDetail(c, ball, ctx)
  return {
    id: c.ref,
    kind: 'item',
    glyph: c.pr
      ? { icon: 'pr_open', tone: 'ok', label: 'PR abierto' }
      : { icon: 'issue_open', tone: 'ok', label: 'Issue abierto' },
    chips,
    ref: { text: short(c.ref), open: c.url },
    text: clip(c.title, 200),
    sub: clip(sub, 200),
    word: stageWord(c, ctx),
    ...(ball.who === 'you' ? { state: 'wait' } : {}),
    in: [`r-${c.repo.split('/')[1] ?? c.repo}`],
    tooltip: clip(`${c.ref} · ${c.status ?? '—'}\n${c.why ?? ball.text}`, 600),
    a11y: clip(`${c.title}, ${ball.text}`, 200),
    open: 'card',
    ...(detail ? { detail: { md: detail } } : {}),
    actions: cardActions(c, ball, ctx),
    drag: {
      kind: c.pr ? 'pr' : 'issue',
      ref: c.ref,
      url: c.pr?.url ?? c.url,
      title: clip(c.title, 200),
      facts: [
        ...(failed(c) ? ['ci_red'] : []),
        ...(ball.who === 'you' ? ['mine'] : []),
        ...(ball.who === 'nobody' ? ['unowned'] : []),
        ...(c.epic ? ['epic'] : []),
      ],
    },
  }
}

/** La fila de una card en «Falló»: el outcome en `bad`, cuántas veces y ⟲ a mano. */
export function failedRow(c: Card, ctx: Ctx): Record<string, unknown> {
  const base = cardRow(c, ctx)
  const exit = c.last?.exit ?? c.kind ?? 'falló'
  const n = streak(c)
  const when = c.last?.closed_at ?? c.since
  return {
    ...base,
    chips: undefined,
    sub: `✗ ${exit}${n > 1 ? ` ×${n}` : ''} · ${c.status ?? '—'} · ${ago(when, ctx.now)}`,
    word: { text: `✗ ${clip(exit, 14)}`, tone: 'bad' },
    state: undefined,
  }
}
