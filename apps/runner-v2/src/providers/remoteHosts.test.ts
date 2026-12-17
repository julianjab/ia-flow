import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { nodeHandler } from './remoteHosts.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

/** Un servidor node con `nodeHandler` delante de `handler`, en un puerto libre. */
async function serve(handler: (req: Request) => Promise<Response | undefined>): Promise<string> {
  const api = nodeHandler(handler)
  server = createServer((req, res) => {
    void api.handle(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('nodeHandler', () => {
  it('streams the body: an SSE chunk reaches the client before the stream ends', async () => {
    let push: ((chunk: string) => void) | undefined
    let cancelled = false
    const base = await serve(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (chunk) => controller.enqueue(new TextEncoder().encode(chunk))
        },
        cancel() {
          cancelled = true
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    })
    const abort = new AbortController()
    const res = await fetch(`${base}/v1/runs/t/mcp/x`, { signal: abort.signal })
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    push?.('data: uno\n\n')
    const { value } = await reader.read()
    expect(new TextDecoder().decode(value)).toBe('data: uno\n\n')
    // The client leaves: the stream towards the MCP is cut.
    abort.abort()
    await reader.cancel().catch(() => {})
    for (let i = 0; i < 50 && !cancelled; i++) await new Promise((r) => setTimeout(r, 10))
    expect(cancelled).toBe(true)
  })

  it('leaves alone what is not of the hosts API', async () => {
    const base = await serve(async () => new Response('no'))
    expect((await fetch(`${base}/api/inbox`)).status).toBe(404)
  })
})
