/**
 * Bordes de la segunda revisión del PR #385: un stream que acepta la conexión y no manda las
 * cabeceras, un 401 de la API que olvida el token, y una URL insegura que no deja a Ajustes ›
 * Plugins sin respuesta (sólo fallan el daemon y las acciones).
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'

import { RunnerClient } from '../src/runner/client.js'
import { followStream } from '../src/runner/stream.js'

setDefaultTimeout(20_000)
delete process.env.PULSE_TERM_SOCK

const MAIN = join(import.meta.dir, '..', 'src', 'main.ts')

describe('el stream', () => {
  test('un runner que acepta la conexión y no manda cabeceras cae por el tope, no se cuelga', async () => {
    const held: Socket[] = []
    const server = createServer((s) => held.push(s)) // acepta y no contesta nada
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as { port: number }).port
    const downs: string[] = []
    const s = followStream(
      { url: `http://127.0.0.1:${port}`, headers: async () => ({}), idleMs: 150, maxDelayMs: 50 },
      { onOpen: () => {}, onEvent: () => {}, onDown: (reason) => downs.push(reason) },
    )
    const end = Date.now() + 5000
    while (!downs.length && Date.now() < end) await Bun.sleep(20)
    s.stop()
    for (const c of held) c.destroy()
    server.close()
    expect(downs[0]).toBe('sin pings')
  })
})

describe('el token', () => {
  test('un 401 de la API lo olvida; un rechazo firmado (falta GitHub) no', async () => {
    let forgot = 0
    const reply = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
    const mk = (f: typeof fetch) =>
      new RunnerClient({
        url: 'http://127.0.0.1:1',
        token: async () => 't',
        fetchImpl: f,
        onUnauthorized: () => forgot++,
      })
    await mk(reply(401, { error: 'token' }))
      .tasks()
      .catch(() => {})
    expect(forgot).toBe(1)
    await mk(reply(401, { ok: false, message: 'Iniciá sesión con GitHub' })).action(
      'a/b#1',
      'retry',
      'gh',
    )
    expect(forgot).toBe(1)
  })
})

describe('una URL insegura', () => {
  const run = async (args: string[]) => {
    const home = mkdtempSync('/tmp/pi-e-')
    const proc = Bun.spawn(['bun', MAIN, ...args], {
      env: {
        ...process.env,
        PULSE_IAFLOW_HOME: home,
        IA_FLOW_API_URL: 'http://runner.example.com',
        IA_FLOW_API_TOKEN: 'x',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { stdout, stderr, code }
  }

  test('self status --json la pone en problems y config get devuelve la config', async () => {
    const st = await run(['self', 'status', '--json'])
    expect(st.code).toBe(0)
    expect(JSON.parse(st.stdout).problems[0]).toStartWith('el runner tiene que ir por https')
    const cfg = await run(['config', 'get', '--json'])
    expect(cfg.code).toBe(0)
    expect(JSON.parse(cfg.stdout).runner_url).toBe('http://runner.example.com')
  })

  test('el daemon y las acciones no arrancan', async () => {
    const act = await run(['action', 'a/b#1', 'retry'])
    expect(act.code).toBe(1)
    expect(act.stderr).toContain('https')
  })
})
