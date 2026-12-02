/**
 * Una sola instancia de pulse-iaflowd (pulse-term T660): el lock, SIGTERM y `quit` con un
 * suscriptor conectado, y un segundo `daemon` que no le roba el socket al primero. Cada caso
 * levanta el daemon de verdad (`main.ts daemon`) en una carpeta de /tmp contra el runner falso y
 * sin pulse-termd.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ControlClient } from '../src/control.js'
import { lockHolder, lockPath, pidAlive, takeLock } from '../src/daemon/lock.js'
import { FakeRunner, RUNNER_TOKEN } from './fake-runner.js'

setDefaultTimeout(30_000)

const MAIN = join(import.meta.dir, '../src/main.ts')

async function waitFor(fn: () => boolean, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error(`no llegó: ${what}`)
    await Bun.sleep(30)
  }
}

describe('takeLock', () => {
  const dir = mkdtempSync('/tmp/pi-l-')
  const path = join(dir, 'c.sock.lock')
  afterEach(() => rmSync(path, { force: true }))

  test('con otro vivo falla con su pid; al soltarlo se puede tomar', () => {
    const release = takeLock(path, 111, () => true)
    expect(() => takeLock(path, 222, () => true)).toThrow('ya corre (pid 111)')
    release()
    expect(existsSync(path)).toBe(false)
    takeLock(path, 222, () => true)
    expect(lockHolder(path, () => true)).toBe(222)
  })

  test('el de un pid muerto se reemplaza', () => {
    writeFileSync(path, '999999\n')
    takeLock(path, 333, (pid) => pid === 333)
    expect(lockHolder(path, () => true)).toBe(333)
  })

  test('soltar no borra el lock que ya es de otro', () => {
    const release = takeLock(path, 444, () => true)
    writeFileSync(path, '555\n')
    release()
    expect(lockHolder(path, () => true)).toBe(555)
  })
})

describe('pulse-iaflowd, una sola instancia', () => {
  let dir = ''
  let runner: FakeRunner
  const kids: ChildProcess[] = []
  let subs: ControlClient[] = []

  const env = () => {
    const e: NodeJS.ProcessEnv = {
      ...process.env,
      PULSE_IAFLOW_HOME: dir,
      IA_FLOW_API_URL: runner.url,
      IA_FLOW_API_TOKEN: RUNNER_TOKEN,
      PULSE_IAFLOW_NO_TERM: '1',
    }
    delete e.PULSE_TERM_SOCK
    delete e.PULSE_IAFLOW_SOCK
    return e
  }
  const sock = () => join(dir, 'control.sock')
  /** La CLI sin bloquear: el test es el padre del daemon y tiene que poder recogerlo cuando sale. */
  const cli = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, MAIN, ...args], {
      env: env(),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, status] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ])
    return { status, stdout, stderr }
  }

  /** Un daemon con un suscriptor conectado, como el de pulse-flow. */
  async function daemonWithSubscriber(): Promise<ChildProcess> {
    const d = spawn(process.execPath, [MAIN, 'daemon'], { env: env(), stdio: 'ignore' })
    kids.push(d)
    await waitFor(() => existsSync(sock()), 'el socket')
    const sub = await ControlClient.connect(sock(), 2000)
    await sub.request('subscribe', { name: 'flow' })
    subs.push(sub)
    return d
  }

  const setup = () => {
    dir = mkdtempSync('/tmp/pi-i-')
    runner = new FakeRunner().start()
  }
  afterEach(() => {
    for (const s of subs) s.close()
    subs = []
    for (const k of kids.splice(0)) if (k.pid && pidAlive(k.pid)) k.kill('SIGKILL')
    runner.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  test('SIGTERM lo termina aunque haya un suscriptor, y suelta el socket y el lock', async () => {
    setup()
    const d = await daemonWithSubscriber()
    expect(lockHolder(lockPath(sock()))).toBe(d.pid!)
    d.kill('SIGTERM')
    await waitFor(() => !pidAlive(d.pid!), 'que salga', 4000)
    expect(existsSync(sock())).toBe(false)
    expect(existsSync(lockPath(sock()))).toBe(false)
  })

  test('quit vuelve cuando el daemon ya no está', async () => {
    setup()
    const d = await daemonWithSubscriber()
    const r = await cli('quit')
    expect(r.status).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, stopped: true, pid: d.pid })
    expect(pidAlive(d.pid!)).toBe(false)
    expect(existsSync(lockPath(sock()))).toBe(false)
  })

  test('un segundo daemon no arranca ni le toca el socket al primero', async () => {
    setup()
    const d = await daemonWithSubscriber()
    const second = await cli('daemon')
    expect(second.status).toBe(1)
    expect(second.stderr).toContain(`ya corre (pid ${d.pid})`)
    expect(JSON.parse((await cli('daemon', '--detach')).stdout)).toMatchObject({ running: true })
    const c = await ControlClient.connect(sock(), 2000)
    expect((await c.request('status', {})).pid).toBe(d.pid)
    c.close()
  })

  test('tras quit, uno nuevo arranca solo', async () => {
    setup()
    const d = await daemonWithSubscriber()
    expect((await cli('quit')).status).toBe(0)
    expect(pidAlive(d.pid!)).toBe(false)
    const d2 = spawn(process.execPath, [MAIN, 'daemon'], { env: env(), stdio: 'ignore' })
    kids.push(d2)
    await waitFor(() => lockHolder(lockPath(sock())) === d2.pid && existsSync(sock()), 'el nuevo')
  })
})
