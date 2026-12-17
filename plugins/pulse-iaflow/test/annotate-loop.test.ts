/**
 * T288 — el bucle de anotaciones: pulse-iaflowd reaccionaba a su propio `annotated` y su dedupe no
 * quitaba el `at: now` de `needs`/`summary`, así que con una card «✋ te toca» volvía a anotar (y a
 * releer preguntas y PRs) cada pocos segundos. Mide cuántos `annotate` salen con el runner quieto.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { DEFAULTS } from '../src/config.js'
import { ControlClient } from '../src/control.js'
import { Daemon } from '../src/daemon/daemon.js'
import { annotationKey } from '../src/pulse/custodia.js'
import { PulseLink } from '../src/pulse/link.js'
import type { Exec } from '../src/runner/token.js'
import { FakeRunner, RUNNER_TOKEN } from './fake-runner.js'
import { FakeTermd } from './fake-termd.js'

setDefaultTimeout(30_000)
delete process.env.PULSE_TERM_SOCK

const dir = mkdtempSync('/tmp/pi-loop-')
const runner = new FakeRunner()
const termd = new FakeTermd(join(dir, 't.sock'))
const exec: Exec = async (argv) =>
  argv.join(' ') === 'gh auth token'
    ? { code: 0, stdout: 'gho_tokendepruebadejulian0000000000\n' }
    : { code: 1, stdout: '' }
let d: Daemon
let t: ControlClient

const annotates = () =>
  termd.received.filter((r) => r.op === 'annotate' && r.owner === 'iaflow' && r.meta?.indicators)

beforeAll(async () => {
  runner.start()
  await termd.start()
  t = await ControlClient.connect(termd.socket, 3000, 'pulse-termd')
  const pane = (await t.request('create', { cwd: dir, mode: 'tab' })).pane.id
  await t.request('annotate', { pane, owner: 'iaflow', meta: { role: 'custodia' } })
  d = new Daemon({
    cfg: { ...DEFAULTS, runner_url: runner.url },
    socket: join(dir, 'c.sock'),
    files: null,
    termSocket: termd.socket,
    exec,
    env: { IA_FLOW_API_TOKEN: RUNNER_TOKEN },
    tokenFile: join(dir, 'no-hay-token'),
    timing: { downGraceMs: 300, slowMs: 60_000, tickMs: 50, debounceMs: 50 },
  })
  await d.start()
})

afterAll(async () => {
  await d?.stop()
  t?.close()
  termd.stop()
  runner.stop()
  rmSync(dir, { recursive: true, force: true })
})

test('con una card «te toca» y el runner quieto no se anota en bucle', async () => {
  await Bun.sleep(600) // el primer sync, con todo lo que dispara
  const settled = annotates().length
  expect(settled).toBeGreaterThan(0)
  const start = Date.now()
  await Bun.sleep(2500)
  const extra = annotates().length - settled
  const perMinute = Math.round((extra / (Date.now() - start)) * 60_000)
  console.log(`T288 anotaciones con el runner quieto: ${extra} en 2,5 s (${perMinute}/min)`)
  expect(extra).toBe(0)
})

test('el eco de lo que anotamos no re-sincroniza; una anotación ajena de iaflow sí', async () => {
  const panes = (await t.request('list')).panes as { id: string }[]
  const pane = panes[0]?.id as string
  const calls: string[] = []
  const link = new PulseLink(termd.socket, {
    onAsk: () => {},
    onPanes: () => void calls.push('panes'),
    onUp: () => {},
  })
  link.start()
  await waitUp(link)
  await link.annotate(pane, { indicators: null })
  await Bun.sleep(150)
  expect(calls).toEqual([])
  // otra conexión (la persona marcando la custodia a mano) anota con el mismo owner
  await t.request('annotate', { pane, owner: 'iaflow', meta: { role: 'custodia' } })
  await Bun.sleep(150)
  expect(calls).toEqual(['panes'])
  link.stop()
})

test('annotationKey: el `at` de needs no cuenta; un cambio de texto sí', () => {
  const meta = (text: string, at: number) => ({
    indicators: { needs: { text, tone: 'warn', at }, runner: null },
    summary: { text: 'Runner quieto', pending: 1, at },
  })
  expect(annotationKey(meta('✋ 1', 1), 'p')).toBe(annotationKey(meta('✋ 1', 99), 'p'))
  expect(annotationKey(meta('✋ 1', 1), 'p')).not.toBe(annotationKey(meta('✋ 2', 1), 'p'))
  expect(annotationKey(meta('✋ 1', 1), 'p')).not.toBe(annotationKey(meta('✋ 1', 1), 'q'))
  // el `at` de un runner caído (down_since) es estable y sí distingue
  const down = (at: number) => ({ indicators: { runner: { text: 'caído', at }, needs: null } })
  expect(annotationKey(down(1), 'p')).not.toBe(annotationKey(down(2), 'p'))
})

async function waitUp(link: PulseLink): Promise<void> {
  for (let i = 0; i < 100 && !link.up; i++) await Bun.sleep(30)
  expect(link.up).toBe(true)
}
