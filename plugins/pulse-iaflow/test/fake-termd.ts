/**
 * Un pulse-termd de mentira para cuando pulse-term no está instalado: sólo las ops que usa
 * pulse-iaflow (`status`, `subscribe`, `list`, `ask`, `asks`, `unask`, `answer`, `annotate`,
 * `notice`, `notices`, `create`, `ref_done`), con la misma forma que docs/protocol.md. Anota lo que recibe.
 */
import { createServer, type Server, type Socket } from 'node:net'

type Ask = Record<string, any> & { id: string; state: string }

const chars = (t: unknown) => [...String(t ?? '')].length
const bytes = (v: unknown) => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v))

/** Lo que pulse-termd no acepta en un `ask` (`crates/termd/src/features/ask/check.rs`): lo rechaza, no lo corta. */
export function checkAsk(a: Record<string, any>): string | undefined {
  if (a.key !== undefined && (!a.key || bytes(a.key) > 128)) return '`key` va de 1 a 128 bytes'
  if (!String(a.title ?? '').trim() || chars(a.title) > 200)
    return 'el título va de 1 a 200 caracteres'
  if (chars(a.detail) > 4000) return 'el detalle pasa de 4000 caracteres'
  if (!Array.isArray(a.options) || !a.options.every((o: unknown) => typeof o === 'string'))
    return 'options: una lista de textos'
  if (!a.options.length || a.options.length > 9) return 'de 1 a 9 opciones'
  if (a.options.some((o: string) => !o.trim())) return 'una opción vacía'
  if (a.recommended !== undefined && a.recommended >= a.options.length)
    return '`recommended` no es una de las opciones'
  if (a.meta && bytes(a.meta) > 4096) return '`meta` es un objeto de hasta 4096 bytes'
  if (a.tag !== undefined && (!a.tag || chars(a.tag) > 32)) return '`tag` va de 1 a 32 caracteres'
  for (const c of a.confirms ?? [])
    if (c.option >= a.options.length || !c.text.trim() || chars(c.text) > 200)
      return '`confirms[].text` va de 1 a 200 caracteres'
  for (const n of a.notes ?? [])
    if (n.option >= a.options.length || !n.label.trim() || chars(n.label) > 60)
      return '`notes[].label` va de 1 a 60 caracteres'
  return undefined
}

export class FakeTermd {
  readonly received: Record<string, any>[] = []
  readonly asks: Ask[] = []
  readonly notices: Record<string, any>[] = []
  readonly panes: Record<string, any>[] = []
  private subs = new Set<Socket>()
  private server: Server | null = null
  private next = 0

  constructor(
    readonly socket: string,
    readonly features: string[] = ['ask', 'ask_no_pane', 'ask_key', 'notice'],
  ) {}

  start(): Promise<void> {
    this.server = createServer((conn) => {
      let buf = ''
      conn.setEncoding('utf8')
      conn.on('data', (chunk: string) => {
        buf += chunk
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          if (!line.trim()) continue
          const req = JSON.parse(line)
          this.received.push(req)
          const result = this.handle(req, conn)
          conn.write(
            `${JSON.stringify(result instanceof Error ? { id: req.id, ok: false, error: { code: 'bad_request', message: result.message } } : { id: req.id, ok: true, result })}\n`,
          )
        }
      })
      conn.on('close', () => this.subs.delete(conn))
      conn.on('error', () => {})
    })
    return new Promise((r) => this.server?.listen(this.socket, () => r()))
  }

  stop(): void {
    for (const s of this.subs) s.destroy()
    this.server?.close()
  }

  private emit(e: Record<string, unknown>): void {
    for (const s of this.subs) s.write(`${JSON.stringify(e)}\n`)
  }

  private handle(req: Record<string, any>, conn: Socket): unknown {
    switch (req.op) {
      case 'status':
        return { protocol: 1, features: this.features }
      case 'subscribe':
        this.subs.add(conn)
        return { subscription: 1 }
      case 'list':
        return { panes: this.panes, windows: [] }
      case 'create': {
        const p = { id: `pulse-${++this.next}`, owners: {} }
        this.panes.push(p)
        return { pane: p }
      }
      case 'annotate': {
        const p = this.panes.find((x) => x.id === req.pane)
        if (!p) return new Error('not_found')
        const o = (p.owners[req.owner] ??= { meta: {} })
        for (const [k, v] of Object.entries(req.meta ?? {})) {
          if (v === null) delete o.meta[k]
          else o.meta[k] = v
        }
        // Como el de verdad: el evento llega después de la respuesta, no antes.
        setTimeout(() => this.emit({ event: 'annotated', pane: p.id, owner: req.owner }), 30)
        return { pane: p }
      }
      case 'ask': {
        const bad = checkAsk(req)
        if (bad) return new Error(bad)
        const same = this.asks.find((a) => a.key && a.key === req.key && a.owner === req.owner)
        if (same) return same
        const { id: _id, op: _op, ...rest } = req
        const a: Ask = { ...rest, id: `ask-${++this.next}`, state: 'open', created_at: Date.now() }
        this.asks.push(a)
        this.emit({ event: 'ask_changed', ask: a })
        return a
      }
      case 'asks':
        return { asks: this.asks }
      case 'unask': {
        const a = this.asks.find((x) => x.id === req.ask)
        if (!a) return new Error('not_found')
        a.state = 'withdrawn'
        this.emit({ event: 'ask_changed', ask: a })
        return a
      }
      case 'ref_done': {
        // como el de verdad: sólo las que nombran ese ref y esperan ese `how`
        const gone = this.asks.filter(
          (a) =>
            a.state === 'open' &&
            a.close_when?.includes(req.how) &&
            a.refs?.some((r: any) => r.kind === req.ref.kind && r.id === req.ref.id),
        )
        for (const a of gone) {
          a.state = 'withdrawn'
          a.retired = { ref: req.ref, why: 'ref_done', how: req.how, at: Date.now() }
          this.emit({ event: 'ask_changed', ask: a })
        }
        return { withdrawn: gone.map((a) => a.id) }
      }
      case 'answer': {
        const a = this.asks.find((x) => x.id === req.ask)
        if (!a) return new Error('not_found')
        a.state = 'answered'
        a.answer =
          req.option !== undefined
            ? { option: req.option, text: a.options[req.option], note: req.note, by: req.by }
            : { text: req.text, by: req.by }
        if (this.features.includes('ask_lane'))
          a.answered = {
            where: req.by ?? 'unknown',
            option: req.option,
            text: a.answer.text,
            at: Date.now(),
          }
        this.emit({ event: 'ask_changed', ask: a })
        return a
      }
      case 'notice': {
        const n = { ...req, id: `notice-${++this.next}`, at: Date.now() }
        this.notices.unshift(n)
        this.emit({ event: 'notice', notice: n })
        return { notice: n }
      }
      case 'notices':
        return { notices: this.notices }
      default:
        return new Error(`unknown_op ${req.op}`)
    }
  }
}
