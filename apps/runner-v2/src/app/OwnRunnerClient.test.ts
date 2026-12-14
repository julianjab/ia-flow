import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  blockedAddress,
  nodeRequest,
  OwnRunnerClient,
  type PinnedTarget,
  type RequestPort,
  RunnerUnreachableError,
  UrlNotAllowedError,
} from './OwnRunnerClient.js'

const PUBLIC_IP = '203.0.113.10'

/** Un transporte falso: anota a qué IP se conectaría cada llamada y contesta `status`. */
function spyRequest(status = 200, body = '{}') {
  const connected: PinnedTarget[] = []
  const request: RequestPort = async (target) => {
    connected.push(target)
    return { status, body: Buffer.from(body) }
  }
  return { connected, request }
}

const resolveTo =
  (...addresses: string[]) =>
  async () =>
    addresses

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('no falló')
}

describe('blockedAddress', () => {
  it('blocks loopback, private, link-local, 0/8 and IPv4 inside IPv6', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1%en0',
      '::ffff:127.0.0.1',
      '::ffff:a9fe:a9fe',
      '::ffff:10.0.0.1',
      '64:ff9b::10.0.0.1',
    ]) {
      expect([ip, blockedAddress(ip)]).toEqual([ip, expect.any(String)])
    }
  })

  it('lets public addresses through', () => {
    for (const ip of [PUBLIC_IP, '8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) {
      expect([ip, blockedAddress(ip)]).toEqual([ip, undefined])
    }
  })
})

describe('OwnRunnerClient.check', () => {
  it('only https, without credentials', async () => {
    const client = new OwnRunnerClient({ resolve: resolveTo(PUBLIC_IP) })
    expect((await rejection(client.check('http://runner.example.test'))).message).toContain(
      'sólo https',
    )
    expect((await rejection(client.check('ftp://runner.example.test'))).message).toContain(
      'sólo https',
    )
    expect(
      (await rejection(client.check('https://someone:pw@runner.example.test'))).message,
    ).toContain('credenciales')
    expect(await client.check('https://runner.example.test')).toMatchObject({
      address: PUBLIC_IP,
      family: 4,
    })
  })

  it('rejects a host that resolves to a private, loopback or metadata address — any of them', async () => {
    for (const ip of ['10.0.0.7', '127.0.0.1', '169.254.169.254']) {
      const client = new OwnRunnerClient({ resolve: resolveTo(PUBLIC_IP, ip) })
      const error = await rejection(client.check('https://runner.example.test'))
      expect(error).toBeInstanceOf(UrlNotAllowedError)
    }
  })

  it('rejects a private IP literal without asking DNS', async () => {
    const client = new OwnRunnerClient({
      resolve: async () => {
        throw new Error('no debería resolver')
      },
    })
    for (const url of ['https://10.0.0.1', 'https://[::ffff:127.0.0.1]', 'https://[fd00::1]']) {
      expect(await rejection(client.check(url))).toBeInstanceOf(UrlNotAllowedError)
    }
  })

  it('loopback only with the dev flag, and only loopback', async () => {
    const off = new OwnRunnerClient({ resolve: resolveTo('127.0.0.1') })
    expect(await rejection(off.check('http://127.0.0.1:3093'))).toBeInstanceOf(UrlNotAllowedError)
    const on = new OwnRunnerClient({ allowLoopback: true, resolve: resolveTo('10.0.0.1') })
    expect(await on.check('http://127.0.0.1:3093')).toMatchObject({ address: '127.0.0.1' })
    expect(await on.check('http://localhost:3093')).toMatchObject({ address: '127.0.0.1' })
    // El flag no abre otras redes privadas ni http a cualquier host.
    expect(await rejection(on.check('http://10.0.0.1'))).toBeInstanceOf(UrlNotAllowedError)
    expect(await rejection(on.check('https://runner.example.test'))).toBeInstanceOf(
      UrlNotAllowedError,
    )
  })
})

describe('OwnRunnerClient.call', () => {
  it('connects to the address it validated, even if DNS changes afterwards (rebinding)', async () => {
    const answers = [[PUBLIC_IP], ['127.0.0.1']]
    const { connected, request } = spyRequest()
    const client = new OwnRunnerClient({ request, resolve: async () => answers.shift() ?? [] })
    await client.call('https://runner.example.test', 'api/app/info', { method: 'GET', headers: {} })
    expect(connected.map((target) => target.address)).toEqual([PUBLIC_IP])
    expect(connected[0]?.url.href).toBe('https://runner.example.test/api/app/info')
    // La segunda resolución ya es privada: el intento se rechaza antes de conectar.
    const error = await rejection(
      client.call('https://runner.example.test', 'api/app/info', { method: 'GET', headers: {} }),
    )
    expect(error).toBeInstanceOf(UrlNotAllowedError)
    expect(connected).toHaveLength(1)
  })

  it('a 3xx is an error and is not followed; a 5xx too, without its body', async () => {
    const redirect = new OwnRunnerClient({
      request: spyRequest(302).request,
      resolve: resolveTo(PUBLIC_IP),
    })
    const error = await rejection(
      redirect.call('https://runner.example.test', 'x', { method: 'GET', headers: {} }),
    )
    expect(error).toBeInstanceOf(RunnerUnreachableError)
    expect(error.message).toContain('redirección')
    const failing = new OwnRunnerClient({
      request: spyRequest(500, 'stack secreto del otro lado').request,
      resolve: resolveTo(PUBLIC_IP),
    })
    const failure = await rejection(
      failing.call('https://runner.example.test', 'x', { method: 'GET', headers: {} }),
    )
    expect(failure.message).not.toContain('secreto')
  })
})

describe('nodeRequest', () => {
  let server: Server | undefined
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  async function listen(handler: Parameters<typeof createServer>[1]): Promise<number> {
    server = createServer(handler)
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
  }

  it('opens the socket to the pinned address, with the original Host', async () => {
    const port = await listen((req, res) => res.end(String(req.headers.host)))
    // `runner.example.test` no resuelve: si llega, fue por la IP fijada.
    const response = await nodeRequest(
      { url: new URL(`http://runner.example.test:${port}/x`), address: '127.0.0.1', family: 4 },
      { method: 'GET', headers: {}, timeoutMs: 2_000 },
    )
    expect(response).toEqual({ status: 200, body: Buffer.from(`runner.example.test:${port}`) })
  })

  it('gives up after the timeout', async () => {
    const port = await listen(() => {
      // Nunca contesta.
    })
    const client = new OwnRunnerClient({ allowLoopback: true, timeoutMs: 50 })
    const error = await rejection(
      client.call(`http://127.0.0.1:${port}`, 'api/app/info', { method: 'GET', headers: {} }),
    )
    expect(error).toBeInstanceOf(RunnerUnreachableError)
    expect(error.message).toBe('no respondió a tiempo')
  })
})
