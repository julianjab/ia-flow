/**
 * Un runner de ia-flow falso para los tests: la API que lee pulse-iaflow (`/api/runner`, `/api/tasks`,
 * `/api/inbox`, el detalle, la épica, `/api/explain`), las acciones firmadas y `/api/stream` por SSE.
 * Anota cada pedido (con sus cabeceras) y deja empujar eventos al stream o cortarlo. Nunca habla con
 * el runner de verdad.
 */
import type { Inbox, Tasks } from '@ia-flow/shared'

import { detail, epic, inbox, tasks } from './fixtures.js'

export const RUNNER_TOKEN = 'tok-runner-de-prueba'

export type Seen = { method: string; path: string; headers: Record<string, string>; body?: any }

export class FakeRunner {
  readonly seen: Seen[] = []
  state: { tasks: Tasks; inbox: Inbox } = { tasks: tasks(), inbox: inbox() }
  /** Un rechazo firmado (`runnerApi.ts`, `signedPost`): `{ ok: false, message }` con su status, y nada más. */
  reject: { status: number; message: string } | null = null
  /** Lo que contesta una acción. */
  actionResult = { ok: true, message: 'hecho', github_login: 'julianjab' }
  /** La acción contesta 200 con algo que no es JSON. */
  garbled = false
  /** Con otro status, la acción contesta eso (502: el runner falló). */
  actionStatus = 200
  /** `/api/inbox` contesta 500. */
  inboxFails = false
  /** `/api/stream` contesta este status (401: token rechazado). */
  streamStatus = 200
  private streams = new Set<ReadableStreamDefaultController<Uint8Array>>()
  private server: ReturnType<typeof Bun.serve> | null = null
  private port = 0

  start(): this {
    this.server = Bun.serve({
      // sin esto escucha en todas las interfaces, y otro programa puede tener ese puerto en 127.0.0.1
      hostname: '127.0.0.1',
      port: this.port,
      idleTimeout: 0,
      fetch: (req) => this.handle(req),
    })
    this.port = this.server.port as number
    return this
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  /** Lo apaga (el runner «cae»); `start()` lo vuelve a levantar en el mismo puerto. */
  stop(): void {
    for (const s of this.streams) {
      try {
        s.close()
      } catch {}
    }
    this.streams.clear()
    this.server?.stop(true)
    this.server = null
  }

  push(event: unknown): void {
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)
    for (const s of this.streams) s.enqueue(bytes)
  }

  get streaming(): number {
    return this.streams.size
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const headers = Object.fromEntries(req.headers.entries())
    const body = req.method === 'POST' ? await req.json().catch(() => null) : undefined
    this.seen.push({ method: req.method, path: url.pathname + url.search, headers, body })
    if (headers['x-ia-flow-token'] !== RUNNER_TOKEN)
      return Response.json({ error: 'token' }, { status: 401 })
    const p = url.pathname
    if (p === '/api/stream' && this.streamStatus !== 200)
      return Response.json({ error: 'token' }, { status: this.streamStatus })
    if (p === '/api/stream') {
      let ctl: ReadableStreamDefaultController<Uint8Array>
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          ctl = c
          this.streams.add(c)
          c.enqueue(new TextEncoder().encode(': ok\n\n'))
        },
        cancel: () => {
          this.streams.delete(ctl)
        },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    }
    if (p === '/api/runner')
      return Response.json({
        service: 'ia-flow-runner',
        version: '0.41.2',
        projects: [],
        github_login: { device_flow: false },
        assistant: false,
      })
    if (p === '/api/tasks') return Response.json(this.state.tasks)
    if (p === '/api/inbox')
      return this.inboxFails
        ? Response.json({ error: 'se cayó' }, { status: 500 })
        : Response.json(this.state.inbox)
    if (p === '/api/explain')
      return Response.json({
        ref: url.searchParams.get('ref'),
        event: { type: 'item.status', summary: {} },
        source: 'last_event',
        decisions: [
          {
            pipeline_id: 'build',
            source_id: 'p',
            verdict: 'mismatch',
            reason: 'maxRuns alcanzado',
          },
        ],
      })
    const m = /^\/api\/tasks\/([^/]+)\/([^/]+)\/(\d+)(\/epic|\/actions)?$/.exec(p)
    if (m) {
      const ref = `${m[1]}/${m[2]}#${m[3]}`
      if (m[4] === '/epic') return Response.json(epic())
      if (m[4] === '/actions') {
        if (!headers['x-github-token'])
          return Response.json({ ok: false, message: 'falta GitHub' }, { status: 401 })
        if (this.reject)
          return Response.json(
            { ok: false, message: this.reject.message },
            { status: this.reject.status },
          )
        if (this.garbled) return new Response('<html>')
        if (this.actionStatus >= 500)
          return new Response('bad gateway', { status: this.actionStatus })
        return Response.json(this.actionResult)
      }
      if (!this.state.tasks.tasks.some((t) => t.ref === ref))
        return Response.json({ error: 'no' }, { status: 404 })
      return Response.json(detail(ref))
    }
    return Response.json({ error: 'no' }, { status: 404 })
  }
}
