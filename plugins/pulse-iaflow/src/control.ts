/**
 * JSON por línea sobre un socket Unix: el `control.sock` de pulse-iaflowd (en `0600`, como el de
 * pulse-githubd y pulse-slackd) y, con el mismo cliente, el `term.sock` de pulse-termd
 * (docs/protocol.md de pulse-term). Una petición lleva `id` y `op`, y su respuesta el mismo `id`; a
 * una conexión suscrita le llegan además líneas sin `id` con `event`.
 *
 * → { "id": 1, "op": "subscribe", "name"?, "filter"?, "since"? }  ← { …, "result": { subscription, seq, replayed } }
 *                                                                 ← { "event": "envelope", "subscription": 1, "seq": …, … }
 * → { "id": 2, "op": "ack", "subscription": 1, "seq": 40 }        ← { …, "result": { cursor } }
 * → { "id": 3, "op": "view", "query": "is:need repo:core" }      ← { …, "result": <la vista del kit> }
 * → { "id": 4, "op": "complete", "query": "is:", "cursor": 3 }   ← { …, "result": <el popover o null> }
 * → { "id": 4, "op": "status" } · { "op": "refresh" } · { "op": "quit" }
 */
import { connect, createServer, type Server, type Socket } from 'node:net'

export type Request = { id?: number | string; op: string } & Record<string, any>
export type Reply = {
  id?: number | string
  ok: boolean
  result?: any
  error?: { code: string; message: string }
}

/** Lo más que se le junta a una conexión que no lee: pasado eso, se la corta (un suscriptor colgado no llena la memoria). */
export const MAX_BUFFERED = 8 * 1024 * 1024

/** Escribe una línea si la conexión sigue y no está atorada; `false` si no. */
export function writeLine(conn: Socket, line: string): boolean {
  if (conn.destroyed) return false
  if (conn.writableLength > MAX_BUFFERED) {
    conn.destroy()
    return false
  }
  conn.write(`${line}\n`)
  return true
}

/** El servidor: una función por petición; lo que lanza va como error (`code` si tiene, si no `failed`). */
export function serveControl(
  handle: (req: Request, conn: Socket) => Promise<unknown>,
  onClose: (conn: Socket) => void,
): Server {
  return createServer((conn) => {
    let buf = ''
    conn.setEncoding('utf8')
    conn.on('data', (chunk: string) => {
      buf += chunk
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (!line) continue
        let req: Request
        try {
          req = JSON.parse(line)
        } catch {
          writeLine(
            conn,
            JSON.stringify({
              id: null,
              ok: false,
              error: { code: 'bad_request', message: 'no es JSON' },
            }),
          )
          continue
        }
        handle(req, conn).then(
          (result) =>
            writeLine(conn, JSON.stringify({ id: req.id, ok: true, result: result ?? {} })),
          (e: any) =>
            writeLine(
              conn,
              JSON.stringify({
                id: req.id,
                ok: false,
                error: { code: e?.code ?? 'failed', message: String(e?.message ?? e) },
              }),
            ),
        )
      }
    })
    conn.on('close', () => onClose(conn))
    conn.on('error', () => {})
  })
}

/** Una conexión al daemon. `request` casa la respuesta por `id`; los eventos van a `onEvent`. */
export class ControlClient {
  private next = 0
  private buf = ''
  private pending = new Map<number, (r: Reply) => void>()
  private closeHandlers: (() => void)[] = []
  private eventHandlers: ((e: Record<string, any>) => void)[] = []

  private constructor(
    private readonly sock: Socket,
    private readonly who: string,
  ) {
    sock.setEncoding('utf8')
    sock.on('data', (chunk: string) => {
      this.buf += chunk
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i)
        this.buf = this.buf.slice(i + 1)
        let msg: any
        try {
          msg = JSON.parse(line)
        } catch {
          continue
        }
        if (typeof msg?.event === 'string') {
          for (const h of this.eventHandlers) h(msg)
        } else if (typeof msg?.id === 'number') {
          this.pending.get(msg.id)?.(msg)
          this.pending.delete(msg.id)
        }
      }
    })
    sock.on('close', () => {
      for (const p of this.pending.values())
        p({ ok: false, error: { code: 'closed', message: `${this.who} cerró la conexión` } })
      this.pending.clear()
      for (const cb of this.closeHandlers) cb()
    })
    sock.on('error', () => {})
  }

  static connect(path: string, timeoutMs = 1000, who = 'pulse-iaflowd'): Promise<ControlClient> {
    return new Promise((resolve, reject) => {
      const sock = connect(path)
      const timer = setTimeout(() => {
        sock.destroy()
        reject(new Error(`${who} no contesta`))
      }, timeoutMs)
      sock.once('connect', () => {
        clearTimeout(timer)
        resolve(new ControlClient(sock, who))
      })
      sock.once('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
    })
  }

  onClose(cb: () => void): void {
    this.closeHandlers.push(cb)
  }

  onEvent(cb: (e: Record<string, any>) => void): void {
    this.eventHandlers.push(cb)
  }

  /** Manda y espera la respuesta; un error del daemon lanza con su `code`. */
  async request(
    op: string,
    params: Record<string, unknown> = {},
    timeoutMs = 10_000,
  ): Promise<any> {
    const id = ++this.next
    const reply = await new Promise<Reply>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, error: { code: 'timeout', message: `${this.who} no contestó ${op}` } })
      }, timeoutMs)
      this.pending.set(id, (r) => {
        clearTimeout(timer)
        resolve(r)
      })
      this.sock.write(`${JSON.stringify({ id, op, ...params })}\n`)
    })
    if (!reply.ok)
      throw Object.assign(new Error(reply.error?.message ?? 'error'), { code: reply.error?.code })
    return reply.result
  }

  close(): void {
    this.sock.end()
  }
}
