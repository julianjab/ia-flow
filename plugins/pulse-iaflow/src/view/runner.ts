/**
 * La vista `iaflow.runner` (SPEC-39 §3, Runner.html): el JSON del kit de vistas de pulse-term
 * (SPEC 33, «La vista (JSON)»). Responde «¿quién tiene la pelota en cada card?». Sin segmentos
 * (pulse-term T647): lo que se escribe en el campo (`query.ts`) elige qué se ve; vacío es Activas (por
 * etapa, lo que espera primero, con las épicas arriba), `is:failed` lo que falló e `is:today` lo
 * hecho hoy. Con el campo vacío (o `is:active`) y la vista ancha (`PULSE_TERM_VIEW_WIDTH` ≥ 800)
 * manda las secciones en el orden del tablero y `layout: "board"`, que el kit todavía no pinta (cae
 * a la lista). Puro.
 */
import type { Config } from '../config.js'
import { ballOf, type Card, failed, mergeOrder, short } from '../model/cards.js'
import { clip, hhmm, span, today, usd } from '../model/format.js'
import type { Snapshot } from '../model/snapshot.js'
import type { Sessions } from '../pulse/sessions.js'
import { type Cond, domainOf, matchCard, matchDone, parse, plain } from './query.js'
import { BIN, type Ctx, cardRow, failedRow } from './rows.js'

/** Lo que pide un `{segment}` de antes de T647 (un manifiesto viejo), escrito como en el campo. */
export function segmentQuery(raw: string | undefined): string {
  return raw === 'fallo' ? 'is:failed' : raw === 'hoy' ? 'is:today' : ''
}

export type ViewInput = {
  snap: Snapshot
  /** Lo escrito en el campo; vacío es Activas. */
  query: string
  cfg: Config
  now: number
  width?: number
  /** La vista sale del cache porque pulse-iaflowd no corre. */
  stale?: { since: number }
  /** La carpeta de cada repo para «⤓ Aquí» (`pulse/dirs.ts`). */
  dirs?: Ctx['dirs']
  /** Los paneles de pulse-termd y el del foco, para `session:` (T708). */
  sessions?: Sessions
}

const BOARD_MIN_WIDTH = 800

/** Las cards de las columnas que se ven (Refine…Review). */
function active(snap: Snapshot, cfg: Config): Card[] {
  return snap.cards.filter((c) => c.status && cfg.stages.includes(c.status))
}

/** Lo que espera (tuyo, sin nadie) primero; después lo que corre; dentro, lo más viejo arriba. */
function rank(c: Card): number {
  const who = ballOf(c).who
  return who === 'you' ? 0 : who === 'nobody' ? 1 : who === 'runner' || who === 'ci' ? 2 : 3
}

function epicChipOf(c: Card, snap: Snapshot): string | undefined {
  if (!c.epic) return undefined
  const epic = snap.epics[c.epic.ref]
  if (!epic) return `épica ${c.epic.done}/${c.epic.total}`
  const pos = mergeOrder(epic).findIndex((ch) => ch.ref === c.ref)
  return pos >= 0 ? `épica ${pos + 1}/${epic.children.length}` : undefined
}

function epicSection(snap: Snapshot): Record<string, unknown> | null {
  const byEpic = new Map<string, Card[]>()
  for (const c of snap.cards) {
    if (!c.epic) continue
    byEpic.set(c.epic.ref, [...(byEpic.get(c.epic.ref) ?? []), c])
  }
  if (!byEpic.size) return null
  const rows = [...byEpic.entries()].map(([ref, kids]) => {
    const epic = snap.epics[ref]
    const meta = kids[0]?.epic
    const running = kids.find((k) => ballOf(k).who === 'runner') ?? kids[0]
    const cost = kids.reduce((s, k) => s + k.cost_usd, 0)
    const done = meta?.done ?? 0
    const total = meta?.total ?? kids.length
    const lines: string[] = []
    if (epic) {
      lines.push('Orden de merge:')
      const order = mergeOrder(epic)
      order.forEach((ch, i) => {
        const card = snap.cards.find((c) => c.ref === ch.ref)
        const waits = (ch.blocked_by ?? [])
          .map((b) => order.findIndex((o) => o.ref === b))
          .filter((n) => n >= 0 && order[n]?.state === 'open')
        const state =
          ch.state === 'closed'
            ? 'mergeado'
            : waits.length
              ? `espera a ${(waits[0] as number) + 1}`
              : card
                ? ballOf(card).text
                : (ch.status ?? 'abierta')
        lines.push(
          `${i + 1}. ${ch.state === 'closed' ? '✓ ' : ''}${short(ch.ref)} ${clip(ch.title, 60)} · ${state}`,
        )
      })
    }
    return {
      id: ref,
      kind: 'item',
      glyph: { icon: 'issue_open', tone: 'ok', label: 'Épica' },
      ref: { text: short(ref), open: epic?.epic.url ?? running?.url },
      text: clip(meta?.title ?? ref, 200),
      sub: `épica ${done} de ${total} · en ${running?.status ?? '—'} · ${usd(cost)}`,
      in: [`r-${ref.split('/')[1]?.split('#')[0] ?? ref}`],
      ...(lines.length ? { detail: { md: lines.join('\n').slice(0, 4000) } } : {}),
      actions: [
        {
          id: 'open',
          label: 'Épica ↗',
          place: ['detail', 'menu'],
          open: epic?.epic.url ?? running?.url,
        },
      ],
      drag: {
        kind: 'issue',
        ref,
        url: epic?.epic.url ?? '',
        title: meta?.title ?? ref,
        facts: ['epic'],
      },
    }
  })
  return { id: 'epicas', label: 'Épicas', count: rows.length, open: true, first: true, rows }
}

function stageSections(
  snap: Snapshot,
  ctx: Ctx,
  board: boolean,
  conds: Cond[] = [],
): Record<string, unknown>[] {
  const order = board ? ctx.cfg.stages : [...ctx.cfg.stages].reverse()
  const cards = active(snap, ctx.cfg).filter((c) => matchCard(c, conds, ctx.cfg))
  return order
    .map((stage) => {
      const rows = cards
        .filter((c) => c.status === stage)
        .sort((a, b) => rank(a) - rank(b) || Date.parse(a.since) - Date.parse(b.since))
        .map((c) => cardRow(c, ctx, epicChipOf(c, snap)))
      return {
        id: `stage-${stage.toLowerCase()}`,
        label: stage,
        count: rows.length,
        open: true,
        rows,
      }
    })
    .filter((s) => board || s.rows.length > 0)
}

function doneRows(snap: Snapshot, now: number, conds: Cond[] = []): Record<string, unknown>[] {
  return snap.done_today
    .filter((d) => today(new Date(d.at).toISOString(), now) && matchDone(d, conds))
    .sort((a, b) => b.at - a.at)
    .map((d) => ({
      id: d.ref,
      kind: 'item',
      glyph: d.pr
        ? { icon: 'pr_merged', tone: 'ok', label: 'Mergeado' }
        : { icon: 'issue_closed', tone: 'ok', label: 'Cerrada' },
      ref: { text: short(d.ref), open: d.url },
      text: clip(d.title, 200),
      sub: `✓ ${d.pr ? 'mergeado ' : ''}${hhmm(new Date(d.at).toISOString())}`,
      state: 'done',
      in: [`r-${d.ref.split('/')[1]?.split('#')[0] ?? d.ref}`],
      actions: [{ id: 'open', label: 'Card ↗', place: ['menu'], open: d.url }],
    }))
}

/** Lo de arriba: cuántas te necesitan, cuántas corren, sin nadie y el costo del día. */
export function counts(snap: Snapshot, cfg: Config, now: number) {
  const cards = active(snap, cfg)
  const balls = cards.map(ballOf)
  const dayCost = snap.cards
    .flatMap((c) => c.runs ?? [])
    .filter((r) => today(r.started_at, now))
    .reduce((s, r) => s + (r.cost?.usd ?? 0), 0)
  return {
    needs: balls.filter((b) => b.who === 'you').length,
    running: balls.filter((b) => b.who === 'runner').length,
    nobody: balls.filter((b) => b.who === 'nobody').length,
    failed: snap.cards.filter(failed).length,
    active: cards.length,
    done: doneRows(snap, now).length,
    dayCost,
  }
}

function notices(input: ViewInput): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const r = input.snap.runner
  if (input.stale)
    out.push({
      tone: 'warn',
      text: `pulse-iaflowd no corre: esto es lo último que guardó (hace ${span(input.now - input.stale.since)}).`,
      link: {
        id: 'start',
        label: 'Arrancarlo',
        argv: [BIN, 'self', 'enable'],
        progress: 'Arrancando…',
      },
    })
  else if (r.down_since)
    out.push({
      tone: 'warn',
      text: clip(
        `El runner de ia-flow no contesta hace ${span(input.now - r.down_since)}${r.error ? ` (${r.error})` : ''}. Lo de abajo es lo último que se supo.`,
        200,
      ),
    })
  else if (r.slow)
    out.push({
      tone: 'warn',
      text: 'El runner de ia-flow está lento: el stream no manda nada hace rato.',
    })
  return out
}

export function runnerView(input: ViewInput): Record<string, unknown> {
  const { snap, cfg, now } = input
  const ctx: Ctx = { now, cfg, explains: snap.explains, holds: snap.holds, dirs: input.dirs }
  const n = counts(snap, cfg, now)
  const conds = parse(input.query, input.sessions)
  const domain = domainOf(conds)
  const all = plain(conds)
  const board = all && (input.width ?? 0) >= BOARD_MIN_WIDTH
  const down = !!snap.runner.down_since || !!input.stale
  const live = snap.runner.live && !down
  let sections: Record<string, unknown>[]
  if (domain === 'failed') {
    const rows = snap.cards
      .filter((c) => failed(c) && matchCard(c, conds, cfg))
      .map((c) => failedRow(c, ctx))
    sections = [{ id: 'fallo', label: 'Falló', count: rows.length, open: true, rows }]
  } else if (domain === 'today') {
    const rows = doneRows(snap, now, conds)
    sections = [{ id: 'hoy', label: 'Hecho hoy', count: rows.length, open: true, rows }]
  } else if (!all) {
    sections = stageSections(snap, ctx, false, conds)
  } else {
    const epics = epicSection(snap)
    sections = [...(epics ? [epics] : []), ...stageSections(snap, ctx, board)]
    if (board) {
      const done = doneRows(snap, now)
      sections.push({
        id: 'done-hoy',
        label: 'Done hoy',
        count: done.length,
        open: true,
        rows: done,
      })
    }
  }
  const countsLine = [
    n.needs
      ? { text: `${n.needs} te ${n.needs === 1 ? 'necesita' : 'necesitan'}`, tone: 'warn' }
      : null,
    n.running ? { text: `${n.running} corriendo` } : null,
    n.nobody ? { text: `${n.nobody} sin nadie`, tone: 'warn' } : null,
    n.dayCost > 0 ? { text: `hoy ${usd(n.dayCost)}` } : null,
  ].filter(Boolean)
  return {
    v: 1,
    ...(board ? { layout: 'board' } : {}),
    summary: {
      title: 'Runner',
      meta: `ia-flow · ${live ? 'en vivo' : down ? 'caído' : 'conectando'}${snap.runner.version ? ` · v${snap.runner.version}` : ''}`,
      status: {
        tone: live ? (snap.runner.slow ? 'warn' : 'ok') : 'bad',
        text: live ? 'en vivo' : 'sin conexión',
      },
      counts: countsLine,
      settings: true,
    },
    ...(down
      ? { badge: { dot: 'bad', hint: 'el runner no contesta' } }
      : n.needs
        ? { badge: { count: n.needs, tone: 'warn', hint: `${n.needs} te necesitan` } }
        : {}),
    notices: notices(input),
    header_actions: [
      {
        id: 'refresh',
        label: 'Releer',
        glyph: '↻',
        argv: [BIN, 'refresh'],
        progress: 'Releyendo…',
      },
    ],
    empty:
      !all && domain === 'active'
        ? {
            title: `Nada con «${clip(input.query.trim(), 60)}»`,
            help: 'Prueba con menos o limpia la búsqueda: vacío es Activas.',
            glyph: '·',
            tone: 'muted',
          }
        : domain === 'failed'
          ? {
              title: 'Nada falló',
              help: 'Ninguna card terminó su última ejecución en falla.',
              glyph: '✓',
              tone: 'ok',
            }
          : domain === 'today'
            ? {
                title: 'Nada terminado hoy',
                help: 'Las cards que se cierren hoy salen aquí.',
                glyph: '·',
                tone: 'muted',
              }
            : {
                title: 'Nada activo',
                help: 'El runner no tiene cards en Refine, Build ni Review.',
                glyph: '✓',
                tone: 'ok',
              },
    sections,
  }
}
